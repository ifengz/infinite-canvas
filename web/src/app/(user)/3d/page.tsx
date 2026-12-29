"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { App } from "antd";
import { saveAs } from "file-saver";
import localforage from "localforage";
import { Archive, Box, Camera, Clapperboard, Download, FileDown, FolderOpen, ImagePlus, PanelRight, Plus, Redo2, Trash2, Undo2, X } from "lucide-react";
import { WorkbenchFrame, type WorkbenchPicker } from "@/components/layout/workbench-frame";
import { getDataUrlByteSize, MAX_IMPORTED_IMAGE_BYTES } from "@/lib/image-utils";
import { imageToDataUrl } from "@/services/image-storage";
import { renderDirector, renderSpace } from "@/services/api/director";
import { useUserStore } from "@/stores/use-user-store";
import { DirectorAI, TaskElapsed } from "./director-ai";
import { MAX_PLAN_BYTES, parsePlan, materials, type Plan } from "./code-film";
import { backupDraft, lengthOf, MAX_BACKUP_BYTES, motions, parseShots, presets, readDraft, recoverDraft, restoreDraft, sliceShots, spliceShots, type Draft, type Range, type Shot } from "./storyboard";

const ScenePreview = dynamic(() => import("./scene-preview"), { ssr: false });
const FilmPreview = dynamic(() => import("./film-preview").then((module) => module.FilmPreview), { ssr: false });
const finishes = ["涂层金属", "不锈钢", "陶瓷", "玻璃", "塑料", "石材", "木材", "墙面", "黄铜", "发光面"];
const empty: Draft = { versions: [{ images: [], shots: [] }], index: 0, prompt: "", preset: 0, part: null };
const drafts = localforage.createInstance({ name: "infinite-canvas", storeName: "director_drafts" });
const icon = "inline-grid size-8 shrink-0 place-items-center rounded-lg hover:bg-foreground/5 disabled:opacity-30";
const field = "h-8 min-w-0 rounded-md border bg-background px-2 text-xs";

async function preparePhoto(file: Blob) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > MAX_IMPORTED_IMAGE_BYTES) throw new Error("请选择 32 MB 以内的 JPG、PNG 或 WebP 图片");
    const bitmap = await createImageBitmap(file);
    try {
        const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("无法处理商品图");
        context.fillStyle = "white";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const image = canvas.toDataURL("image/jpeg", .9);
        if (getDataUrlByteSize(image) > 2 * 1024 * 1024) throw new Error("图片压缩后超过 2 MB，请缩小后重试");
        return image;
    } finally {
        bitmap.close();
    }
}

export default function DirectorPage() {
    const account = useUserStore(state => state.user?.id);
    return account ? <Director key={account} account={String(account)} /> : null;
}

function Director({ account }: { account: string }) {
    const { message, modal } = App.useApp();
    const [damaged, setDamaged] = useState<{ raw: Draft } & ReturnType<typeof recoverDraft>>();
    const enabled = useUserStore(state => state.user?.role === "admin") && process.env.NODE_ENV === "development";
    const [draft, setDraft] = useState<Draft>(empty);
    const [saved, setSaved] = useState<Draft>();
    const [error, setError] = useState("");
    const [picker, setPicker] = useState<WorkbenchPicker>(null);
    const [range, select] = useState<Range | null>(null);
    const [importing, setImporting] = useState(false);
    const [planning, setPlanning] = useState(false);
    const [panel, setPanel] = useState(true);
    const [failed, setFailed] = useState("");
    const [frames, setFrames] = useState<number | null>(null);
    const controller = useRef<AbortController | null>(null);
    const upload = useRef<HTMLInputElement>(null);
    const project = useRef<HTMLInputElement>(null);
    const queue = useRef(Promise.resolve());
    const flush = useRef<(() => void) | null>(null);
    const { versions, index, prompt, preset, part } = draft;
    const { images, shots, plan } = versions[index];
    const pick = useCallback((part: number | null) => {
        setDraft(previous => previous.part === part ? previous : { ...previous, part });
    }, []);
    const [camera, move] = useState<Plan["camera"]>();
    const [picture, setPicture] = useState<string>();
    const [clip, setClip] = useState<string>();
    const [rendering, setRendering] = useState<"png" | "blend" | "mp4">();
    const activePart = part !== null ? plan?.objects[part] : undefined;
    useEffect(() => () => { if (picture) URL.revokeObjectURL(picture); }, [picture]);
    useEffect(() => () => { if (clip) URL.revokeObjectURL(clip); }, [clip]);
    const { width, height, label } = presets[preset];
    const total = lengthOf(shots);
    const busy = importing || frames !== null || planning || !!rendering;
    const selected = useMemo(() => range && !plan ? sliceShots(shots, range.start, range.end) : [], [shots, plan, range]);
    const selectionKey = `${index}:${range?.start}:${range?.end}`;

    useEffect(() => {
        if (!navigator.locks) {
            setError("无法保护本机草稿，请使用 HTTPS 或 localhost 打开导演台");
            return;
        }
        const session = new AbortController();
        const { signal } = session;
        const waiting = window.setTimeout(() => setError("此草稿正在其他标签页编辑，关闭该页后将自动打开最新版本"), 500);
        navigator.locks.request(`director_drafts:${account}`, { signal }, async () => {
            window.clearTimeout(waiting);
            const value = await drafts.getItem<Draft>(account);
            if (signal.aborted) return;
            try {
                const initial = value === null ? empty : readDraft(value);
                setError("");
                setDraft(initial);
                setSaved(initial);
            } catch (reason) {
                if (value === null) throw reason;
                setError(reason instanceof Error ? reason.message : "草稿损坏");
                setDamaged({ raw: value, ...recoverDraft(value) });
            }
            await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
            await queue.current;
        }).catch(reason => {
            window.clearTimeout(waiting);
            if (!signal.aborted) setError(`无法打开草稿：${reason.message}`);
        });
        const savePending = () => flush.current?.();
        const leave = () => {
            window.clearTimeout(waiting);
            savePending();
            session.abort();
            controller.current?.abort();
        };
        const resume = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); };
        window.addEventListener("pagehide", leave);
        window.addEventListener("pageshow", resume);
        document.addEventListener("visibilitychange", savePending);
        return () => {
            window.removeEventListener("pagehide", leave);
            window.removeEventListener("pageshow", resume);
            document.removeEventListener("visibilitychange", savePending);
            leave();
        };
    }, [account]);

    useEffect(() => {
        if (!saved || draft === saved) return;
        let current = true;
        const save = () => {
            if (flush.current !== save) return;
            flush.current = null;
            queue.current = queue.current.then(() => drafts.setItem(account, draft)).then(() => {
                if (current) { setSaved(draft); setError(""); }
            }).catch(reason => { if (current) setError(`本机保存失败：${reason.message}`); });
        };
        flush.current = save;
        const timer = draft.versions === saved.versions && draft.prompt !== saved.prompt ? window.setTimeout(save, 350) : undefined;
        if (timer === undefined) save();
        return () => { current = false; window.clearTimeout(timer); };
    }, [draft, saved, account]);

    function resetView() {
        setPicture(undefined);
        setClip(undefined);
        move(undefined);
        setFailed("");
        select(null);
    }
    function record(next: Shot[], photos = images, proposal?: Plan, keepSelection = false) {
        const film = { images: photos, shots: next.length ? parseShots(next, photos.length) : [], plan: proposal };
        setDraft(previous => {
            const history = [...previous.versions.slice(0, previous.index + 1), film].slice(-16);
            return { ...previous, versions: history, index: history.length - 1, part: keepSelection ? previous.part : null, prompt: proposal && !keepSelection ? "" : previous.prompt };
        });
        resetView();
    }
    function jump(position: number) {
        if (busy) return;
        setDraft({ ...draft, index: position, part: null, prompt: part === null ? prompt : "" });
        resetView();
    }
    function apply(next: Shot[]) {
        record(range ? spliceShots(shots, range, next, images.length) : next);
    }
    async function add(files: Blob[] | Promise<Blob[]>) {
        if (busy) return;
        setImporting(true);
        try {
            const sources = await files;
            if (sources.length + images.length > 6) throw new Error("每个工程最多 6 张商品图");
            const photos = [...images];
            for (const file of sources) {
                const image = await preparePhoto(file);
                photos.push(image);
            }
            record(shots, photos, plan, true);
        } catch (reason) {
            message.error(reason instanceof Error ? reason.message : "商品图读取失败");
        } finally { setImporting(false); }
    }
    async function recover(next: Draft) {
        if (!damaged || importing) return;
        setImporting(true);
        try {
            await drafts.setItem(`${account}:damaged`, damaged.raw);
            await drafts.setItem(account, next);
            setDraft(next);
            setSaved(next);
            setError("");
            setDamaged(undefined);
        } catch (reason) { message.error(reason instanceof Error ? reason.message : "恢复失败"); }
        finally { setImporting(false); }
    }
    async function openProject(file: File) {
        setImporting(true);
        try {
            if (file.size > MAX_BACKUP_BYTES) throw new Error("备份不能超过 64 MiB");
            const value = JSON.parse(await file.text());
            if (value?.format === "director-v1") {
                const next = restoreDraft(value);
                for (const image of new Set(next.versions.flatMap(film => film.images))) {
                    const bitmap = await createImageBitmap(await (await fetch(image)).blob());
                    bitmap.close();
                }
                const confirmed = await modal.confirm({ title: `恢复备份中的 ${next.versions.length} 个版本？`, content: "将下载当前草稿备份，再替换本机历史、参考图和提示词。", okText: "备份并恢复", cancelText: "取消" });
                if (!confirmed) return;
                saveAs(backupDraft(draft), "恢复前的导演台备份.json");
                setDraft(next);
                resetView();
            } else {
                if (file.size > MAX_PLAN_BYTES) throw new Error("工程不能超过 1 MiB");
                record([], [], parsePlan(value));
            }
            setPanel(true);
        } catch (reason) {
            message.error(reason instanceof Error ? reason.message : "无法打开工程");
        } finally { setImporting(false); }
    }
    async function produce() {
        if (importing || controller.current) return;
        const task = new AbortController();
        controller.current = task;
        setFailed("");
        setFrames(0);
        try {
            const file = await renderDirector({ images, shots }, width, height, setFrames, task.signal);
            if (!task.signal.aborted) {
                saveAs(file, `${label}-${width}x${height}.mp4`);
                message.success(`已生成 ${total} 秒视频`);
            }
        } catch (reason) {
            if (!task.signal.aborted) setFailed(reason instanceof Error ? reason.message : "制作失败");
        } finally { controller.current = null; setFrames(null); }
    }
    async function render(format: "png" | "blend" | "mp4", proposal = plan) {
        if (!proposal || controller.current || !enabled) return;
        const task = new AbortController();
        controller.current = task;
        setFailed("");
        setRendering(format);
        try {
            const file = await renderSpace(proposal, format, width, height, task.signal);
            if (task.signal.aborted) return;
            if (format === "png") setPicture(URL.createObjectURL(file));
            else if (format === "mp4") setClip(URL.createObjectURL(file));
            else saveAs(file, "商品场景.blend");
        } catch (reason) {
            if (!task.signal.aborted) setFailed(reason instanceof Error ? reason.message : "渲染失败");
        } finally { controller.current = null; setRendering(undefined); }
    }
    function edit(form: FormData) {
        try {
            const motion = form.get("motion") as Shot["motion"];
            const caption = String(form.get("caption"));
            apply(selected.map(shot => {
                const next = { ...shot, caption: caption || (selected.length > 1 ? shot.caption : "") };
                if (!motion || shot.motion === motion) return next;
                return { image: shot.image, seconds: shot.seconds, motion, caption: next.caption };
            }));
        } catch (reason) { message.error(reason instanceof Error ? reason.message : "修改失败"); }
    }
    const setPrompt = (value: string) => setDraft(previous => ({ ...previous, prompt: value.slice(0, 6000) }));
    function editPart(form: FormData) {
        if (!activePart || !plan || part === null) return;
        const objects = plan.objects.slice();
        objects[part] = { ...activePart, color: String(form.get("color")), material: String(form.get("material")), position: form.getAll("position").map(Number) };
        try { record([], images, parsePlan({ ...plan, objects }), true); }
        catch (reason) { message.error(reason instanceof Error ? reason.message : "修改失败"); }
    }
    if (damaged) return <div className="mx-auto my-auto max-w-md space-y-4 p-5 text-sm">
        <p role="alert">草稿异常：{error}。{damaged.invalid.length > 0 && `无法读取版本 ${damaged.invalid.join("、")}。`}</p>
        <button className={field} onClick={() => saveAs(new Blob([JSON.stringify(damaged.raw)], { type: "application/json" }), "导演台原始草稿.json")}>下载原始草稿</button>
        <button disabled={importing} className="ml-2 text-primary" onClick={() => void recover(damaged.draft.versions.length ? damaged.draft : empty)}>
            {damaged.draft.versions.length ? `保留原稿并恢复 ${damaged.draft.versions.length} 个版本` : "保留原稿并重新开始"}
        </button>
    </div>;
    if (!saved) return <p className="p-5 text-center text-sm" role="status">{error || "正在打开导演台…"}</p>;
    return <WorkbenchFrame picker={picker} onPickerChange={setPicker} onSelectPrompt={setPrompt}
        onInsertAsset={payload => {
            if (busy) return;
            if (payload.kind === "text") return setPrompt(payload.content);
            if (payload.kind !== "image") return message.warning("请选择图片或商品描述");
            void add(imageToDataUrl(payload).then(url => fetch(url)).then(async response => [await response.blob()]));
        }}
        works={versions.flatMap((film, position) => film.plan || film.shots.length ? [{ id: String(position), title: `V${position + 1} · ${film.plan ? `${film.plan.objects.length} 个部件` : `${lengthOf(film.shots)} 秒`}`, detail: film.plan?.product || `${film.shots.length} 个镜头`, onOpen: () => jump(position) }] : []).reverse()}>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto @4xl/main:flex-row">
        <main className="mx-auto flex min-h-[510px] w-full min-w-0 max-w-6xl flex-none flex-col gap-3 px-3 pb-4 sm:px-6 @4xl/main:min-h-0 @4xl/main:flex-1 @4xl/main:overflow-y-auto">
            <input hidden ref={project} aria-label="导入导演工程" type="file" accept=".json" disabled={busy} onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void openProject(file);
            }} />
            <input ref={upload} type="file" multiple hidden accept="image/jpeg,image/png,image/webp" aria-label="上传商品图" disabled={busy} onChange={event => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (files.length) void add(files);
            }} />
            <div className="flex flex-wrap items-center gap-1 border-b border-border pb-2 text-sm">
                <select aria-label="Amazon 视频用途和尺寸" className={`${field} max-w-full`} value={preset} disabled={busy} onChange={event => { setPicture(undefined); setClip(undefined); setDraft({ ...draft, preset: Number(event.target.value) }); }}>
                    <optgroup label="Amazon · 常用视频尺寸">{presets.map((item, position) => <option value={position} key={item.label}>{item.label} · {item.width}×{item.height}</option>)}</optgroup>
                </select>
                <button title="撤销" aria-label="撤销" className={icon} disabled={!index || busy} onClick={() => jump(index - 1)}><Undo2 size={16} /></button>
                <button title="重做" aria-label="重做" className={icon} disabled={index + 1 === versions.length || busy} onClick={() => jump(index + 1)}><Redo2 size={16} /></button>
                <button title="打开工程或恢复备份" aria-label="打开导演工程" className={icon} disabled={busy || !!camera} onClick={() => project.current?.click()}><FolderOpen size={16} /></button>
                <button title="完整备份（含全部历史、参考图和提示词）" aria-label="完整备份" className={icon} disabled={busy || !!camera} onClick={() => {
                    try { saveAs(backupDraft(draft), `导演台备份-V${index + 1}.json`); }
                    catch (reason) { message.error(reason instanceof Error ? reason.message : "备份失败"); }
                }}><Archive size={16} /></button>
                {plan && <button title="保存导演工程（不含参考图）" aria-label="保存导演工程" className={icon} disabled={busy || !!camera} onClick={() => saveAs(new Blob([JSON.stringify(plan)], {type:"application/json"}), `导演工程-V${index + 1}.json`)}><FileDown size={16} /></button>}
                <Link className={icon} title="打开原 3D 建模草稿" aria-label="打开原 3D 建模草稿" href="/3d/modeling"><Box size={16} /></Link>
                <span className="ml-auto hidden text-muted-foreground sm:inline" role="status">{error ? "" : draft !== saved ? "保存中…" : images.length || plan ? "已保存至本机" : ""}</span>
                <button title="创作方案" aria-label="创作方案" aria-expanded={panel} className={icon} onClick={() => setPanel(!panel)}><PanelRight size={16} /></button>
                {(plan || !!shots.length) && <button aria-label={plan ? "导出 Blender" : "导出 MP4"} title={plan ? "导出 Blender" : "导出 MP4"} disabled={busy || !!camera || (!!plan && !enabled)} className="flex h-8 shrink-0 items-center gap-1 rounded-lg bg-primary px-2.5 text-primary-foreground! disabled:opacity-40" onClick={() => plan ? void render("blend") : void produce()}>
                    <Download size={15} /><span className="hidden sm:inline">{plan ? "导出 Blender" : "导出 MP4"}</span>
                </button>}
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {failed && <p role="alert" className="text-sm text-destructive">{failed}</p>}
            {plan ? <>
                <div className="flex min-h-44 flex-1 items-center justify-center overflow-hidden [container-type:size]" inert={busy}>
                    {clip ? <video aria-label="三维运镜样片" className="size-full object-contain" src={clip} controls playsInline muted /> : picture ? <img src={picture} alt="场景渲染结果" className="size-full object-contain" /> :
                        <div className="relative" style={{ width: `min(100cqw, ${100*width/height}cqh)`, aspectRatio: width/height }}>
                            <ScenePreview plan={plan} selected={part} select={pick} move={move} />
                        </div>}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="text-muted-foreground">{clip ? "运镜样片 · 6 秒 · 长边 640 px" : `${picture ? "Cycles 渲染" : "三维预览"} · ${width} × ${height}`}</span>
                    {activePart && <button className="flex max-w-48 items-center gap-1" disabled={busy} onClick={() => pick(null)}><span className="truncate">{activePart.name}</span><X size={12}/></button>}
                    {clip || picture ? <><button className="ml-auto" onClick={() => { setPicture(undefined); setClip(undefined); }}>返回模型</button><button className="flex items-center gap-1" onClick={() => saveAs(clip || picture!, clip ? "三维运镜样片.mp4" : "商品场景.png")}><Download size={14}/>保存 {clip ? "MP4" : "PNG"}</button></> : camera ?
                        <button className="ml-auto flex items-center gap-1" onClick={() => {
                            try { record([], images, parsePlan({ ...plan, camera }), true); }
                            catch { message.error("机位超出范围，请移近场景"); }
                        }}><Camera size={15}/>采用当前机位</button> :
                        <><button className="ml-auto flex items-center gap-1" disabled={!enabled || busy} onClick={() => void render("png")}><Camera size={15}/>渲染图片</button>
                        <button className="flex items-center gap-1 text-primary" title="6 秒环绕推进，长边 640 px，无声" disabled={!enabled || busy} onClick={() => void render("mp4")}><Clapperboard size={15}/>运镜样片</button></>}
                </div>
            </> : shots.length ? <>
                <div className="text-xs text-muted-foreground">静图分镜 · 历史版本</div>
                <FilmPreview images={images} shots={shots} width={width} height={height} range={range} select={select} /></> : images.length ?
                <div className="flex min-h-44 flex-1 items-center justify-center overflow-hidden"><img src={images[0]} alt="商品参考图" className="size-full object-contain" /></div> :
                <div className="grid min-h-44 flex-1 place-items-center">
                    <button onClick={() => upload.current?.click()} disabled={busy} className="flex aspect-video w-full max-w-lg flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-current/20 bg-background/45 transition hover:bg-background/75">
                        <ImagePlus size={32} strokeWidth={1.4} />
                        <span className="font-medium">{importing ? "正在处理商品图…" : "添加商品图"}</span>
                        <span className="text-sm text-muted-foreground">JPG、PNG、WebP · 最多 6 张</span>
                    </button>
                </div>}
            {(rendering || frames !== null) && <div className="flex flex-wrap items-center gap-3 text-xs" role="status">
                <TaskElapsed />
                {rendering ? { png: "Cycles 渲染中…", mp4: "正在渲染 6 秒运镜样片…", blend: "正在保存 Blender 工程…" }[rendering] : frames === 0 ? "准备导出…" : frames === total * 25 ? "正在打包…" : `正在合成 ${frames} / ${total * 25} 帧`}
                <progress className="h-1.5 min-w-10 flex-1 overflow-hidden rounded-full accent-primary" value={frames ?? undefined} max={total * 25 || 1} />
                <button onClick={() => controller.current?.abort()}>取消导出</button>
            </div>}
            {range && !plan && <form key={selectionKey} className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); edit(new FormData(event.currentTarget)); }}>
                <select className={field} name="motion" aria-label="运镜" disabled={busy} defaultValue={selected.length === 1 ? selected[0].motion : ""}>
                    {selected.length > 1 && <option value="">保留运镜</option>}
                    {Object.entries(motions).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </select>
                <input className={`${field} flex-1`} name="caption" aria-label="字幕" disabled={busy} defaultValue={selected.length === 1 ? selected[0].caption : ""} placeholder={selected.length === 1 ? "本段字幕" : "留空保留各镜字幕"} maxLength={40} />
                <button disabled={busy} className="text-xs font-medium" type="submit">应用选段</button>
            </form>}
            <div className="mx-auto w-full max-w-4xl rounded-lg border bg-card p-3 shadow-sm">
                <div className="mb-2 flex items-center gap-1 overflow-x-auto text-xs">
                    {images.map((src, position) => <div key={position} className="relative shrink-0">
                        <img alt={`商品图 ${position + 1}`} className="size-11 rounded-md object-cover" src={src} />
                        <button aria-label={`移除商品图 ${position + 1}`} disabled={busy} className="absolute top-0 right-0 rounded-full bg-background p-0.5" onClick={() => record(shots.filter(shot => shot.image !== position).map(shot => shot.image > position ? { ...shot, image: shot.image - 1 } : shot), images.filter((_, item) => item !== position), plan, true)}><X size={12} /></button>
                    </div>)}
                    <button aria-label="添加图片" title="添加图片" disabled={busy || images.length >= 6} className={icon} onClick={() => upload.current?.click()}><Plus size={18} /></button>
                    <button disabled={busy} className="shrink-0 px-1 hover:underline" onClick={() => setPicker("assets")}>素材</button>
                    <button disabled={busy} className="shrink-0 px-1 hover:underline" onClick={() => setPicker("prompts")}>提示词</button>
                    {(!!images.length || plan) && <button disabled={busy} className={`${icon} ml-auto`} title="清空分镜与图片" aria-label="清空分镜与图片" onClick={() => {record([], []); setPrompt("");}}><Trash2 size={15} /></button>}
                </div>
                {!enabled && <p className="text-xs text-muted-foreground">场景建模与渲染仅开放给开发环境管理员</p>}
                <DirectorAI prompt={prompt} onPrompt={setPrompt} images={images} purpose={`Amazon ${label} · ${width}×${height}`} plan={plan} selected={part} onRunning={setPlanning}
                    onApply={(next, automatic) => {
                        record([], images, next);
                        pick(part);
                        setPanel(true);
                        if (automatic) void render("png", next);
                    }} disabled={!enabled || importing || frames !== null || !!rendering || !!camera} />
            </div>
        </main>
        {panel && <aside className="flex w-full shrink-0 flex-col gap-4 border-t bg-card/70 p-4 text-sm @4xl/main:w-[310px] @4xl/main:overflow-y-auto @4xl/main:border-t-0 @4xl/main:border-l @6xl/main:w-[350px]">
            <div className="flex items-center gap-2 font-medium"><Clapperboard size={17} />场景方案 {plan && <span className="text-xs text-muted-foreground">V{index + 1} · {plan.objects.length} 个部件</span>}
                <button aria-label="收起方案" title="收起方案" className={`${icon} ml-auto`} onClick={() => setPanel(false)}><X size={16} /></button></div>
            {plan ? <>
                <p className="break-words font-medium">{plan.product}</p>
                <p className="break-words leading-6 text-muted-foreground">{plan.setting}</p>
                <label className="space-y-2 border-t pt-3 text-xs">编辑范围
                    <select aria-label="编辑范围" disabled={busy} className={`${field} mt-2 w-full`} value={part ?? ""} onChange={event => { pick(event.target.value === "" ? null : Number(event.target.value)); setPicture(undefined); setClip(undefined); }}>
                        <option value="">整个场景</option>
                        {plan.objects.map((item, position) => <option key={position} value={position}>{position + 1} · {item.name}</option>)}
                    </select>
                </label>
                {activePart && <form key={`${index}:${part}`} className="space-y-3 text-xs" onSubmit={event => { event.preventDefault(); editPart(new FormData(event.currentTarget)); }}>
                    <div className="flex items-center gap-2">材质
                        <select name="material" aria-label="材质" className={`${field} flex-1`} defaultValue={activePart.material}>{materials.map((kind, order) => <option key={kind} value={kind}>{finishes[order]}</option>)}</select>
                        <input type="color" name="color" aria-label="颜色" defaultValue={activePart.color} />
                    </div>
                    <p>位置 · 厘米</p>
                    <div className="flex gap-2">{activePart.position.map((value, axis) => <label key={axis} className="min-w-0">{"XYZ"[axis]}<input name="position" type="number" className={`${field} mt-1 w-full`} required min={-2000} max={2000} step="any" defaultValue={value} /></label>)}</div>
                    <button disabled={busy || !!camera} className="h-9 w-full rounded-md bg-primary text-primary-foreground! disabled:opacity-40">应用部件修改</button>
                </form>}
            </> : <>
                <div className="text-sm font-semibold">创作方向</div>
                {['家庭实景 · 按当地家居习惯布置，保留使用空间和自然光','结构细节 · 分开建立支架、接合件和配件，保持比例','商品棚拍 · 浅色无缝背景，突出材质和边缘反光'].map(direction => <button key={direction} disabled={busy} className="border-b pb-3 text-left hover:text-primary" onClick={() => setPrompt(`${prompt}${prompt ? '\n' : ''}${direction}。以实物参考为准，不增加商品功能。`)}>{direction}</button>)}
            </>}
        </aside>}
        </div>
    </WorkbenchFrame>;
}
