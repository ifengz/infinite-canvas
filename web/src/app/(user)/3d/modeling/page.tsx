"use client";

import localforage from "localforage";
import { Box, Circle, Cone, Cylinder, Lock, LockOpen, Redo2, Scan, SlidersHorizontal, Trash2, Undo2, X } from "lucide-react";
import { nanoid } from "nanoid";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { readDraft, record, restoreOptions, type Draft } from "../editor-history";
import { ModelComposer } from "../model-composer";
import { RenderActions } from "../render-actions";
import type { SceneObject } from "../scene";

const Viewport = dynamic(() => import("../viewport"), { ssr: false });
const drafts = localforage.createInstance({ name: "infinite-canvas", storeName: "studio_3d_drafts" });
const shapes = [
    { shape: "box", name: "方块", Icon: Box, color: "#80b3a4" },
    { shape: "sphere", name: "球体", Icon: Circle, color: "#d69973" },
    { shape: "cylinder", name: "圆柱", Icon: Cylinder, color: "#8ca7cb" },
    { shape: "cone", name: "圆锥", Icon: Cone, color: "#d4b56d" },
] as const;
const tool = "grid size-8 shrink-0 place-items-center rounded-md enabled:hover:bg-foreground/8 disabled:opacity-35";

export default function StudioPage() {
    const userId = useUserStore((state) => state.user?.id);
    return userId ? <Studio key={userId} account={String(userId)} /> : null;
}

function Studio({ account }: { account: string }) {
    const dark = useThemeStore((state) => state.theme === "dark");
    const [draft, setDraft] = useState<Draft>();
    const [error, setError] = useState("");
    const [fitId, setFitId] = useState(0);
    const [expanded, setExpanded] = useState(false);
    const [saved, setSaved] = useState<Draft>();
    const queue = useRef(Promise.resolve());

    useEffect(() => {
        if (!navigator.locks) {
            setError("无法保护本机草稿，请使用 HTTPS 或 localhost 打开场景");
            return;
        }
        const session = new AbortController();
        const { signal } = session;
        const waiting = window.setTimeout(() => setError("此场景正在其他标签页编辑，关闭该页后将自动打开最新版本"), 500);
        navigator.locks.request(`studio_3d_drafts:${account}`, { signal }, async () => {
            window.clearTimeout(waiting);
            const data = readDraft(await drafts.getItem<Draft>(account));
            if (signal.aborted) return;
            setError("");
            setSaved(data);
            setDraft(data);
            await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
            await queue.current;
        }).catch((reason) => {
            window.clearTimeout(waiting);
            if (!signal.aborted) setError(`无法读取本机草稿：${reason.message}`);
        });
        const leave = () => { window.clearTimeout(waiting); session.abort(); };
        const resume = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); };
        window.addEventListener("pagehide", leave);
        window.addEventListener("pageshow", resume);
        return () => {
            window.removeEventListener("pagehide", leave);
            window.removeEventListener("pageshow", resume);
            leave();
        };
    }, [account]);

    useEffect(() => {
        if (!draft || saved === draft) return;
        let current = true;
        queue.current = queue.current.then(() => drafts.setItem(account, draft)).then(() => {
            if (!current) return;
            setSaved(draft);
            setError("");
        }).catch((reason) => {
            if (current) setError(`草稿未保存：${reason.message}`);
        });
        return () => { current = false; };
    }, [account, draft, saved]);

    const select = useCallback((id: string | null) => {
        setDraft((prev) => !prev || prev.selectedId === id ? prev : { ...prev, selectedId: id });
        setExpanded(false);
    }, []);

    if (!draft) return <p role="status" className="p-6 text-center text-sm">{error || "正在打开场景…"}</p>;
    const { frames, index, selectedId } = draft;
    const objects = frames[index];
    const selected = objects.find((object) => object.id === selectedId);
    const previous = selected ? restoreOptions(draft, selected) : [];

    function add({ shape, name, color }: typeof shapes[number]) {
        const id = nanoid();
        const slot = Array.from({ length: 64 }, (_, offset) => offset).find((offset) => !objects.some(({ position }) => position[0] === (offset % 8) * 1.5 && position[2] === Math.floor(offset / 8) * 1.5))!;
        const object: SceneObject = { id, name: `${name} ${slot + 1}`, shape, position: [(slot % 8) * 1.5, 0.5, Math.floor(slot / 8) * 1.5], size: [1, 1, 1], color, locked: false };
        setDraft(record(draft!, [...objects, object], id));
        setExpanded(false);
    }
    function change(patch: Partial<SceneObject>) {
        if (!selected || (selected.locked && patch.locked !== false)) return;
        setDraft(record(draft!, objects.map((item) => item === selected ? { ...item, ...patch } : item)));
    }
    function jump(next: number) {
        const keep = frames[next].some((item) => item.id === selectedId);
        setDraft({ frames, index: next, selectedId: keep ? selectedId : null });
    }

    return (
        <main className="relative flex h-full min-h-0 flex-col bg-[#f3f0f8] dark:bg-[#1e1b23]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-5">
                <div className="flex flex-wrap items-center gap-1">
                    {shapes.map((item) => (
                        <button key={item.name} type="button" className={tool} disabled={objects.length >= 64} title={`添加${item.name}`} aria-label={`添加${item.name}`} onClick={() => add(item)}>
                            <item.Icon size={17} strokeWidth={1.7} />
                        </button>
                    ))}
                    <span className="mx-1 h-4 w-px bg-foreground/15" />
                    <button className={tool} aria-label="撤销" title="撤销" disabled={!index} onClick={() => jump(index - 1)}><Undo2 size={16} /></button>
                    <button className={tool} aria-label="重做" title="重做" disabled={index === frames.length - 1} onClick={() => jump(index + 1)}><Redo2 size={16} /></button>
                    <button className={tool} aria-label="适应视图" title="适应视图" onClick={() => setFitId((value) => value + 1)}><Scan size={16} /></button>
                </div>
                <div className="ml-auto flex items-center gap-3">
                    <span role="status" className="hidden text-xs text-muted-foreground sm:inline">{error ? "" : draft !== saved ? "保存中…" : objects.length ? "已保存至本机" : ""}</span>
                    <RenderActions objects={objects} />
                </div>
            </div>
            {error && <div role="alert" className="px-4 py-1 text-sm text-destructive">{error}</div>}
            <div className="relative min-h-0 flex-1">
                <Viewport objects={objects} selectedId={selectedId} onSelect={select} dark={dark} fitId={fitId} />
                {objects.length > 0 && (
                    <aside className="absolute top-3 right-2 max-h-[calc(100%-1rem)] w-60 max-w-[95%] overflow-auto rounded-lg border border-border bg-background text-sm shadow-sm sm:right-5">
                        <div className="flex items-center gap-1 p-1">
                            <select className="h-8 min-w-0 flex-1 truncate bg-transparent px-2" aria-label="场景对象" value={selectedId ?? ""} onChange={(event) => select(event.target.value || null)}>
                                <option value="">全部对象 · {objects.length}</option>
                                {objects.map((item) => <option key={item.id} value={item.id}>{item.name}{item.locked ? "（锁定）" : ""}</option>)}
                            </select>
                            {selected && <>
                                <button className={`${tool} md:hidden`} aria-expanded={expanded} aria-label="编辑属性" onClick={() => setExpanded(!expanded)}><SlidersHorizontal size={15} /></button>
                                <button className={tool} aria-label={selected.locked ? "解锁" : "锁定"} title={selected.locked ? "解锁" : "锁定"} onClick={() => change({ locked: !selected.locked })}>{selected.locked ? <Lock size={15} /> : <LockOpen size={15} />}</button>
                                <button className={tool} aria-label="取消选择" title="取消选择" onClick={() => select(null)}><X size={16} /></button>
                            </>}
                        </div>
                        {selected && (
                            <fieldset key={selected.id} disabled={selected.locked} className={`${expanded ? "block" : "hidden"} min-w-0 space-y-3 border-t border-border p-3! disabled:opacity-50 md:block`}>
                                <label className="flex items-center gap-3">
                                    颜色
                                    <input type="color" className="h-7 w-10 cursor-pointer" aria-label="对象颜色" value={selected.color} onChange={(event) => change({ color: event.target.value })} />
                                    <span className="font-mono uppercase">{selected.color}</span>
                                </label>
                                {(["position", "size"] as const).map((field) => {
                                    const label = field === "position" ? "位置" : "尺寸";
                                    return <div key={field} className="grid grid-cols-3 gap-1.5">
                                        <span className="col-span-3 text-muted-foreground">{label}</span>
                                        {selected[field].map((value, axis) => (
                                            <label key={`${axis}:${value}`} className="flex min-w-0 items-center gap-1 rounded bg-muted px-1.5 py-2">
                                                <span className="text-muted-foreground">{"XYZ"[axis]}</span>
                                                <input type="number" aria-label={label + "XYZ"[axis]} defaultValue={value} min={field === "size" ? 0.01 : -100} max={100} step="any" className="min-w-0 flex-1 tabular-nums" onKeyDown={(event) => {
                                                    if (event.key === "Enter") event.currentTarget.blur();
                                                }} onBlur={({ target }) => {
                                                    if (!target.value || !target.reportValidity()) {
                                                        target.value = String(value);
                                                        return;
                                                    }
                                                    if (value === target.valueAsNumber) return;
                                                    const vector = [...selected[field]];
                                                    vector[axis] = target.valueAsNumber;
                                                    change({ [field]: vector });
                                                }} />
                                            </label>
                                        ))}
                                    </div>;
                                })}
                                <div className="flex items-center justify-between gap-2">
                                    <select aria-label="恢复此对象" className="h-8 min-w-0 flex-1 truncate bg-transparent disabled:opacity-50" value="" disabled={!previous.length} onChange={(event) => {
                                        const restored = previous.find((entry) => entry.value === event.target.value);
                                        if (restored) change(restored.patch);
                                    }}>
                                        <option value="" disabled>恢复此对象</option>
                                        {previous.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                                    </select>
                                    <button className={tool} aria-label="删除对象" title="删除对象" onClick={() => setDraft(record(draft, objects.filter((item) => item !== selected)))}><Trash2 size={15} /></button>
                                </div>
                            </fieldset>
                        )}
                    </aside>
                )}
            </div>
            <div className="mx-auto max-h-[45%] w-full max-w-3xl overflow-auto p-2 sm:p-4">
                <ModelComposer objects={objects} selectedId={selectedId} onApply={(next) => setDraft(record(draft, next))} />
            </div>
        </main>
    );
}
