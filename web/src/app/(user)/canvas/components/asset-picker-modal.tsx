"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { App, Button, Empty, Input, Modal, Pagination, Popconfirm, Spin, Tabs, Tag, theme } from "antd";
import { ArrowUpRight, CheckCircle2, Download, ImagePlus, Plus, Puzzle, RefreshCw, Search, Share2, Trash2, Upload, UserRoundMinus } from "lucide-react";
import localforage from "localforage";
import { nanoid } from "nanoid";
import { saveAs } from "file-saver";
import { createZip } from "@/lib/zip";
import { detectedImageMime, MAX_IMPORTED_IMAGE_BYTES, safeWebUrl } from "@/lib/image-utils";

import { cn } from "@/lib/utils";
import { useAssetStore, type Asset } from "@/stores/use-asset-store";
import { useUserStore } from "@/stores/use-user-store";
import { AUTH_TOKEN_KEY } from "@/services/api/auth";
import { fetchAssetLibrary, type AssetLibraryItem } from "@/services/api/assets";
import { changeInspiration, fetchInspirations, inspirationBlob, inspirationPageSize, uploadInspiration, type InspirationInfo } from "@/services/api/inspirations";
import { uploadAnonymousTemporaryFile } from "@/services/anonymous-storage";
import { downloadRemoteMedia, uploadAssetMediaFile } from "@/services/file-storage";
import { canUseGlobalStorage, getProxyUrl, loadStorageConfig, queueImagePreview, uploadImage } from "@/services/image-storage";
import type { InsertAssetPayload } from "../types";

export type { InsertAssetPayload } from "../types";

export type AssetPickerTab = "my-assets" | "library";

type Props = {
    open: boolean;
    defaultTab?: AssetPickerTab;
    onInsert: (payload: InsertAssetPayload) => void;
    onClose: () => void;
};

export function AssetPickerModal({ open, defaultTab = "my-assets", onInsert, onClose }: Props) {
    const [activeTab, setActiveTab] = useState<AssetPickerTab>(defaultTab);

    useEffect(() => {
        if (open) setActiveTab(defaultTab);
    }, [open, defaultTab]);

    return (
        <Modal title="选择素材" open={open} onCancel={onClose} footer={null} width={860} destroyOnHidden styles={{ body: { padding: "0 24px 24px", minHeight: 480 } }}>
            <Tabs
                activeKey={activeTab}
                onChange={(key) => setActiveTab(key as AssetPickerTab)}
                items={[
                    { key: "my-assets", label: "我的素材", children: <MyAssetsTab onInsert={onInsert} /> },
                    { key: "library", label: "素材库", children: <LibraryTab onInsert={onInsert} /> },
                ]}
            />
        </Modal>
    );
}

const PAGE_SIZE = 8;

export type Inspiration = InspirationInfo & { blob: Blob };
const sites = [["花瓣", "https://huaban.com/discovery"], ["Pinterest", "https://www.pinterest.com/"], ["站酷", "https://www.zcool.com.cn/"], ["Behance", "https://www.behance.net/"]];
const packageLimit = 64 * 1024 * 1024;

function sourceWithoutParams(value?: string) {
    const safe = safeWebUrl(value);
    if (!safe) return;
    const url = new URL(safe);
    return url.origin + url.pathname;
}

function inspirationStore(owner: string) {
    return localforage.createInstance({ name: `infinite-canvas:inspiration:${owner}`, driver: localforage.INDEXEDDB });
}

async function listInspiration(store: LocalForage) {
    const items: Inspiration[] = [];
    await store.iterate<Inspiration, void>((item) => { items.push(item); });
    return items.sort((first, second) => second.created - first.created);
}

async function inspirationCloud() {
    const config = await loadStorageConfig();
    return Boolean(config.inspirationCloud && canUseGlobalStorage(config));
}

async function saveInspiration(owner: string, source: Blob, meta: Pick<Inspiration, "title" | "sourceUrl" | "sourceImageUrl">, isCurrent: () => boolean) {
    if (!source.size || source.size > MAX_IMPORTED_IMAGE_BYTES) throw new Error("请选择 32 MB 以内的非空图片");
    const bytes = new Uint8Array(await source.arrayBuffer());
    const mime = detectedImageMime(bytes.subarray(0, 64));
    if (!mime || mime === "image/svg+xml") throw new Error("仅支持 PNG、JPEG、WebP 和 GIF");
    const blob = source.slice(0, source.size, mime);
    (await createImageBitmap(blob)).close();
    const cloud = await inspirationCloud();
    if (!isCurrent()) throw new Error("账号已变更，请刷新画布");
    if (cloud) return uploadInspiration(owner, blob, meta);
    const store = inspirationStore(owner);
    const id = bytesToHex(sha256(bytes));
    if (await store.getItem(id)) return false;
    const item = { ...meta, id, blob, created: Date.now() };
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(store.config("name") as string);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        if (!isCurrent()) throw new Error("账号已变更，请刷新画布");
        return await new Promise<boolean>((resolve, reject) => {
            const name = store.config("storeName") as string;
            const transaction = database.transaction(name, "readwrite");
            transaction.objectStore(name).add(item, id);
            transaction.oncomplete = () => resolve(true);
            transaction.onabort = () => transaction.error?.name === "ConstraintError" ? resolve(false) : reject(transaction.error);
        });
    } finally {
        database.close();
    }
}

export function useInspirationReceiver(owner?: string) {
    const client = useQueryClient();
    const { message } = App.useApp();
    useEffect(() => {
        if (!owner) return;
        const session = nanoid();
        let active = true;
        const isCurrent = () => active && useUserStore.getState().user?.id === owner;
        let pending = Promise.resolve();
        const invalidate = (event: StorageEvent) => {
            if (event.key === AUTH_TOKEN_KEY || event.key === null) active = false;
        };
        const receive = (event: MessageEvent) => {
            const port = event.ports[0];
            const payload = event.data;
            if (!port || event.source !== window || event.origin !== location.origin || payload?.type !== "canvas:inspiration") return;
            if (!isCurrent()) {
                port.postMessage({ error: "账号已变更，请刷新画布后重新连接" });
                return;
            }
            if (payload.connect === true) {
                port.postMessage({ session });
                message.success("采集插件已连接");
                return;
            }
            pending = pending.then(async () => {
                if (!isCurrent() || session !== payload.session) {
                    port.postMessage({ error: "请回到画布重新连接插件" });
                    return;
                }
                const sourceUrl = sourceWithoutParams(payload.sourceUrl);
                const sourceImageUrl = sourceWithoutParams(payload.sourceImageUrl);
                const data = payload.base64;
                if (!sourceUrl || !sourceImageUrl || typeof data !== "string" || data.length > 4 * Math.ceil(MAX_IMPORTED_IMAGE_BYTES / 3)) {
                    port.postMessage({ error: "图片或来源无效" });
                    return;
                }
                const blob = new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))]);
                const saved = await saveInspiration(owner, blob, { title: "网页参考图", sourceUrl, sourceImageUrl }, isCurrent);
                if (!isCurrent()) throw new Error("账号已变更");
                port.postMessage({ saved });
                void client.invalidateQueries({ queryKey: ["canvas-inspiration", owner, "mine"] });
            }).catch(() => port.postMessage({ error: isCurrent() ? "未确认保存，请检查灵感库后重试" : "账号已变更，请刷新画布后重新连接" }));
        };
        window.addEventListener("message", receive);
        window.addEventListener("storage", invalidate);
        return () => {
            active = false;
            window.removeEventListener("message", receive);
            window.removeEventListener("storage", invalidate);
        };
    }, [owner, client, message]);
}

async function unpackInspiration(file: File) {
    if (file.size > packageLimit) throw new Error("分享包不能超过 64 MB");
    const { unzipSync } = await import("fflate");
    const names = new Set<string>();
    let total = 0;
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
        filter: (entry) => {
            total += entry.size;
            if (!/^\d+\.(png|jpeg|webp|gif)$/.test(entry.name) || names.has(entry.name) || entry.compression !== 0 ||
                entry.size !== entry.originalSize || entry.size > MAX_IMPORTED_IMAGE_BYTES || total > packageLimit) throw new Error("请选择有效的灵感分享包");
            names.add(entry.name);
            return true;
        },
    });
    if (!names.size) throw new Error("分享包没有图片");
    return Object.entries(entries).map(([name, bytes]) => new File([bytes.slice()], name));
}

export function InspirationModal({ owner, readTransfer, onInsert, onClose }: {
    owner: string;
    readTransfer: (data: DataTransfer, drop: boolean) => { sourceUrl?: string; sourceImageUrl?: string; content: string } | null;
    onInsert: (items: Inspiration[], cloud: boolean) => Promise<void>;
    onClose: () => void;
}) {
    const { message } = App.useApp();
    const { token } = theme.useToken();
    const input = useRef<HTMLInputElement>(null);
    const store = useMemo(() => inspirationStore(owner), [owner]);
    const [selected, setSelected] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const [scope, setScope] = useState("mine");
    const [page, setPage] = useState(1);
    const storage = useQuery({
        queryKey: ["inspiration-storage", owner], queryFn: inspirationCloud, gcTime: 0, retry: false, staleTime: Infinity,
    });
    const cloud = storage.data;
    const query = useQuery({
        queryKey: ["canvas-inspiration", owner, scope, page, cloud], gcTime: 0, retry: false, enabled: cloud !== undefined,
        queryFn: async ({ signal }) => {
            if (cloud) return fetchInspirations(owner, scope, page, signal);
            const local = await listInspiration(store);
            return { items: local, total: local.length };
        },
    });
    const items: InspirationInfo[] = query.data?.items ?? [];
    const team = scope === "team";
    const chosen = items.filter((item) => selected.includes(item.id));
    const allShared = chosen.length > 0 && chosen.every((item) => item.shared);
    const clearSelection = (nextPage: number) => {
        setSelected([]);
        setPage(nextPage);
    };
    const run = async (action: () => Promise<void>) => {
        if (busy) return;
        setBusy(true);
        try {
            await action();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "灵感操作失败");
        } finally {
            setBusy(false);
        }
    };
    const collect = (files: File[], transfer?: DataTransfer) => {
        const origin = transfer && files.length <= 1 ? readTransfer(transfer, true) : null;
        const link = origin?.sourceImageUrl && transfer ? safeWebUrl(transfer.getData("text/uri-list").trim()) : undefined;
        const sourceUrl = sourceWithoutParams(link && link !== origin?.sourceImageUrl ? link : origin?.sourceUrl);
        const sourceImageUrl = sourceWithoutParams(origin?.sourceImageUrl);
        void run(async () => {
            if (!query.data) throw new Error("灵感库尚未就绪");
            if (team) throw new Error("请切换到我的灵感后导入");
            const archive = files.length === 1 && files[0].name.toLowerCase().endsWith(".zip");
            const sources: Blob[] = archive ? await unpackInspiration(files[0]) : files;
            if (!sources.length) {
                const url = origin?.sourceImageUrl;
                if (!url || getProxyUrl(url) === url) throw new Error("请粘贴图片或拖入图片文件");
                try {
                    sources.push(await downloadRemoteMedia(url, { direct: Boolean(new URL(url).search), imageOnly: true, signal: AbortSignal.timeout(20000) }));
                } catch {
                    throw new Error("无法读取网页图片，请复制图片后粘贴，或导入原图文件");
                }
            }
            let duplicates = 0;
            try {
                for (const source of sources) {
                    const title = origin?.sourceImageUrl ? origin.content : source instanceof File ? source.name : "参考图";
                    if (!await saveInspiration(owner, source, { title, sourceUrl, sourceImageUrl }, () => useUserStore.getState().user?.id === owner)) duplicates++;
                }
                message.success(`新增 ${sources.length - duplicates} 张${duplicates ? `，跳过 ${duplicates} 张重复图` : ""}`);
            } finally {
                if (page !== 1) clearSelection(1);
                else await query.refetch();
            }
        });
    };
    useEffect(() => {
        const paste = (event: ClipboardEvent) => {
            if (!event.clipboardData) return;
            event.preventDefault();
            collect(Array.from(event.clipboardData.files), event.clipboardData);
        };
        window.addEventListener("paste", paste, true);
        return () => window.removeEventListener("paste", paste, true);
    });
    const readChosen = async () => {
        const loaded: Inspiration[] = [];
        for (const item of chosen) loaded.push({ ...item, blob: await inspirationBlob(owner, item) });
        if (useUserStore.getState().user?.id !== owner) throw new Error("账号已变更，请刷新画布");
        return loaded;
    };
    const exportZip = async () => {
        if (chosen.reduce((size, item) => size + (item.blob?.size ?? item.bytes ?? 0) + 128, 22) > packageLimit) throw new Error("分享包超过 64 MB，请分批导出");
        const zip = await createZip((await readChosen()).map(({ blob }, index) => ({ name: `${index + 1}.${blob.type.slice(6)}`, data: blob })));
        saveAs(zip, "灵感分享.zip");
    };
    const change = async (action: "share" | "unshare" | "delete") => {
        if (team || !query.data) return;
        try {
            for (const item of chosen) {
                if (cloud) await changeInspiration(owner, item.id, action);
                else if (action === "delete") await store.removeItem(item.id);
            }
            message.success({ share: "已分享至团队灵感", unshare: "已取消分享", delete: "已移除灵感" }[action]);
        } finally {
            clearSelection(page);
            const result = await query.refetch();
            if (page > 1 && result.data?.items.length === 0) setPage(page - 1);
        }
    };
    return (
        <Modal open centered width="94vw" title="灵感" footer={null} onCancel={onClose} closable={!busy} keyboard={!busy} mask={{ closable: !busy }}>
            <div data-canvas-no-zoom onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
                event.preventDefault();
                event.stopPropagation();
                collect(Array.from(event.dataTransfer.files), event.dataTransfer);
            }}>
                <div className="flex flex-wrap items-center gap-3 pb-4">
                    {cloud && <Tabs activeKey={scope} size="small" className="[&_.ant-tabs-nav]:!mb-0" onChange={(next) => { setScope(next); clearSelection(1); }} items={[
                        { key: "mine", label: "我的灵感", disabled: busy }, { key: "team", label: "团队灵感", disabled: busy },
                    ]} />}
                    <Button type="text" title="刷新灵感" aria-label="刷新灵感" icon={<RefreshCw size={15} />} disabled={busy || query.isFetching || cloud === undefined} onClick={() => query.refetch()} />
                    {sites.map(([name, href]) => <a key={name} href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1">{name}<ArrowUpRight size={14} /></a>)}
                    <input ref={input} type="file" multiple hidden accept="image/png,image/jpeg,image/webp,image/gif,.zip" onChange={(event) => {
                        if (event.target.files?.length) collect(Array.from(event.target.files));
                        event.target.value = "";
                    }} />
                    <span className="ml-auto inline-flex items-center gap-1.5 text-xs" style={{ color: token.colorTextSecondary }} title="Chrome / Edge"><Puzzle size={15} />采集插件由管理员分发</span>
                    {!team && <Button disabled={busy || !query.data} icon={<Upload size={15} />} onClick={() => input.current?.click()}>导入图片或分享包</Button>}
                </div>
                <div key={`${scope}-${page}`} className="thin-scrollbar h-[60dvh] overflow-y-auto rounded-lg p-3" style={{ background: token.colorFillQuaternary }}>
                    {storage.isError ? <Button onClick={() => storage.refetch()}>存储配置读取失败，重试</Button> : query.isPending ? <Spin /> : query.isError ? <Button onClick={() => query.refetch()}>读取失败，重试</Button> : !items.length ? (
                        <Empty className="pt-[16vh]" description={team ? "还没有人分享灵感" : "还没有灵感图片"} />
                    ) : <div className="grid grid-cols-[repeat(auto-fill,minmax(min(180px,100%),1fr))] gap-4">
                        {items.map((item) => <InspirationTile key={item.id} owner={owner} item={item} showShared={!team && !!item.shared} selected={selected.includes(item.id)} onToggle={() => !busy && setSelected((ids) => ids.includes(item.id) ? ids.filter((id) => id !== item.id) : [...ids, item.id])} />)}
                    </div>}
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-4">
                    {query.data && <span style={{ color: token.colorTextSecondary }}>{cloud ? "共" : "本机暂存"} {query.data.total} 张 · 已选 {chosen.length}</span>}
                    {cloud && <Pagination size="small" simple hideOnSinglePage disabled={busy} current={page} pageSize={inspirationPageSize} total={query.data?.total} onChange={clearSelection} />}
                    <Button type="text" disabled={!items.length || busy} onClick={() => setSelected(chosen.length === items.length ? [] : items.map((item) => item.id))}>{chosen.length === items.length && items.length ? "取消全选" : "全选本页"}</Button>
                    {!team && <Popconfirm title={`移除选中的 ${chosen.length} 张灵感图？`} description="同时取消分享，不影响已加入画布的副本。" onConfirm={() => run(() => change("delete"))}>
                        <Button type="text" danger title="移除灵感" aria-label="移除灵感" icon={<Trash2 size={16} />} disabled={busy || !chosen.length} />
                    </Popconfirm>}
                    {cloud && !team && <Popconfirm title={allShared ? "取消分享选中的灵感？" : "将选中图片和来源链接分享给所有同事？"} onConfirm={() => run(() => change(allShared ? "unshare" : "share"))}>
                        <Button disabled={busy || !chosen.length} icon={allShared ? <UserRoundMinus size={15} /> : <Share2 size={15} />}>{allShared ? "取消分享" : "分享给团队"}</Button>
                    </Popconfirm>}
                    <Button style={{ marginLeft: "auto" }} disabled={busy || !chosen.length} icon={<Download size={15} />} onClick={() => run(exportZip)}>导出分享包</Button>
                    <Button type="primary" disabled={busy || !chosen.length} icon={<ImagePlus size={16} />} onClick={() => run(async () => { await onInsert(await readChosen(), cloud === true); onClose(); })}>加入画布</Button>
                </div>
            </div>
        </Modal>
    );
}

function InspirationTile({ owner, item, selected, showShared, onToggle }: { owner: string; item: InspirationInfo; selected: boolean; showShared: boolean; onToggle: () => void }) {
    const { token } = theme.useToken();
    const [url, setUrl] = useState<string | null>();
    const tile = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (!tile.current) return;
        let controller: AbortController | undefined;
        let preview: string | undefined;
        const release = () => {
            controller?.abort();
            if (preview) URL.revokeObjectURL(preview);
            preview = undefined;
        };
        const observer = new IntersectionObserver(([entry]) => {
            release();
            setUrl(undefined);
            if (!entry.isIntersecting) return;
            controller = new AbortController();
            const { signal } = controller;
            void queueImagePreview(async () => {
                if (signal.aborted) return;
                const blob = await inspirationBlob(owner, item, signal);
                if (signal.aborted) return;
                preview = URL.createObjectURL(blob);
                setUrl(preview);
            }).catch(() => { if (!signal.aborted) setUrl(null); });
        });
        observer.observe(tile.current);
        return () => {
            observer.disconnect();
            release();
        };
    }, [owner, item]);
    const source = sourceWithoutParams(item.sourceUrl || item.sourceImageUrl);
    return <div className="min-w-0">
        <button ref={tile} type="button" aria-pressed={selected} onClick={onToggle} className="relative block aspect-square w-full cursor-pointer rounded-lg outline-2 hover:opacity-90" style={{ outlineColor: selected ? token.colorPrimary : "transparent", background: token.colorBgContainer }}>
            {url ? <img src={url} alt={item.title} loading="lazy" draggable={false} className="size-full rounded-lg object-contain" /> : url === null ? "读取失败" : <Spin size="small" />}
            {showShared && <span className="absolute top-2 left-2"><Tag>已分享</Tag></span>}
            {selected && <CheckCircle2 className="absolute top-2 right-2 rounded-full" color={token.colorPrimary} fill={token.colorBgContainer} />}
        </button>
        <div className="mt-2 truncate text-xs">{source ? <a href={source} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1">{new URL(source).hostname}<ArrowUpRight size={12} /></a> : item.title}</div>
    </div>;
}

const kindOptions = [
    { label: "全部", value: "all" },
    { label: "文本", value: "text" },
    { label: "图片", value: "image" },
    { label: "视频", value: "video" },
    { label: "音频", value: "audio" },
];

function AssetFilters({ categories, tags, category, selectedTags, onCategoryChange, onTagsChange }: { categories: string[]; tags: string[]; category: string; selectedTags: string[]; onCategoryChange: (value: string) => void; onTagsChange: (values: string[]) => void }) {
    return (
        <div className="grid gap-3">
            <div className="grid gap-2 sm:grid-cols-[56px_minmax(0,1fr)] sm:items-center">
                <div className="text-xs font-medium text-stone-500 dark:text-stone-400">分类</div>
                <div className="thin-scrollbar flex max-h-[112px] flex-wrap gap-2 overflow-y-auto pr-1">
                    {["", ...categories].map((value) => (
                        <Tag.CheckableTag key={value || "all"} checked={category === value} className={cn("prompt-filter-tag", category === value && "is-active")} onChange={() => onCategoryChange(value)}>
                            {value || "全部"}
                        </Tag.CheckableTag>
                    ))}
                </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-[56px_minmax(0,1fr)] sm:items-center">
                <div className="text-xs font-medium text-stone-500 dark:text-stone-400">标签</div>
                <div className="thin-scrollbar flex max-h-[112px] flex-wrap gap-2 overflow-y-auto pr-1">
                    <Tag.CheckableTag checked={selectedTags.length === 0} className={cn("prompt-filter-tag", selectedTags.length === 0 && "is-active")} onChange={() => onTagsChange([])}>
                        全部
                    </Tag.CheckableTag>
                    {tags.map((tag) => (
                        <Tag.CheckableTag
                            key={tag}
                            checked={selectedTags.includes(tag)}
                            className={cn("prompt-filter-tag", selectedTags.includes(tag) && "is-active")}
                            onChange={() => onTagsChange(selectedTags.includes(tag) ? selectedTags.filter((value) => value !== tag) : [...selectedTags, tag])}
                        >
                            {tag}
                        </Tag.CheckableTag>
                    ))}
                </div>
            </div>
        </div>
    );
}

function LibraryTab({ onInsert }: { onInsert: (payload: InsertAssetPayload) => void }) {
    const { message } = App.useApp();
    const [keyword, setKeyword] = useState("");
    const [kindFilter, setKindFilter] = useState("");
    const [category, setCategory] = useState("");
    const [selectedTags, setSelectedTags] = useState<string[]>([]);
    const [page, setPage] = useState(1);
    const [inserting, setInserting] = useState<string | null>(null);

    const query = useQuery({
        queryKey: ["asset-picker-library", keyword, kindFilter, category, selectedTags, page],
        queryFn: () => fetchAssetLibrary({ keyword, type: kindFilter, category, tag: selectedTags, page, pageSize: PAGE_SIZE }),
        retry: false,
    });

    const items = query.data?.items || [];
    const total = query.data?.total || 0;
    const categories = query.data?.categories || [];
    const tags = query.data?.tags || [];

    const handleInsert = async (asset: AssetLibraryItem) => {
        try {
            setInserting(asset.id);
            if (asset.type === "text") {
                onInsert({ kind: "text", content: asset.content, title: asset.title, source: "library" });
            } else if (asset.type === "video") {
                onInsert({ kind: "video", url: asset.url, title: asset.title, source: "library" });
            } else if (asset.type === "audio") {
                onInsert({ kind: "audio", url: asset.url, title: asset.title, source: "library" });
            } else {
                onInsert({ kind: "image", dataUrl: asset.url, title: asset.title, source: "library" });
            }
        } catch {
            message.error("插入失败");
        } finally {
            setInserting(null);
        }
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
                <Input
                    className="w-56"
                    size="small"
                    prefix={<Search className="size-3.5 text-stone-400" />}
                    placeholder="搜索素材"
                    value={keyword}
                    allowClear
                    onChange={(e) => {
                        setPage(1);
                        setKeyword(e.target.value);
                    }}
                />
                <div className="flex min-h-6 items-center gap-1.5">
                    {[
                        { label: "全部", value: "" },
                        { label: "文本", value: "text" },
                        { label: "图片", value: "image" },
                        { label: "视频", value: "video" },
                        { label: "音频", value: "audio" },
                    ].map((opt) => (
                        <Tag.CheckableTag
                            key={opt.value || "all"}
                            checked={kindFilter === opt.value}
                            className={cn("prompt-filter-tag", kindFilter === opt.value && "is-active")}
                            onChange={() => {
                                setPage(1);
                                setKindFilter(opt.value);
                            }}
                        >
                            {opt.label}
                        </Tag.CheckableTag>
                    ))}
                </div>
            </div>
            <AssetFilters categories={categories} tags={tags} category={category} selectedTags={selectedTags} onCategoryChange={(value) => { setPage(1); setCategory(value); }} onTagsChange={(values) => { setPage(1); setSelectedTags(values); }} />

            {query.isLoading ? (
                <div className="flex justify-center py-16">
                    <Spin />
                </div>
            ) : items.length ? (
                <div className="grid grid-cols-4 gap-3">
                    {items.map((asset) => (
                        <PickerCard key={asset.id} title={asset.title} kind={asset.type} cover={asset.coverUrl} loading={inserting === asset.id} onClick={() => void handleInsert(asset)} />
                    ))}
                </div>
            ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有素材" className="py-12" />
            )}

            {total > PAGE_SIZE && (
                <div className="flex justify-center">
                    <Pagination size="small" current={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} showSizeChanger={false} />
                </div>
            )}
        </div>
    );
}

function PickerCard({ title, kind, cover, loading, onClick }: { title: string; kind: string; cover: string; loading?: boolean; onClick: () => void }) {
    return (
        <button
            type="button"
            className="group relative cursor-pointer overflow-hidden rounded-lg border border-stone-200 bg-white text-left transition hover:border-stone-400 hover:shadow-md dark:border-stone-700 dark:bg-stone-900 dark:hover:border-stone-500"
            onClick={onClick}
            disabled={loading}
        >
            {cover ? (
                <img src={cover} alt={title} className="aspect-[4/3] w-full object-cover" />
            ) : (
                <div className="flex aspect-[4/3] items-center justify-center bg-stone-100 p-3 text-center text-xs leading-5 text-stone-500 dark:bg-stone-800 dark:text-stone-400">{title}</div>
            )}
            <div className="p-2.5">
                <div className="flex items-center justify-between gap-2">
                    <span className="line-clamp-1 text-xs font-medium text-stone-800 dark:text-stone-200">{title}</span>
                    <Tag className="m-0 shrink-0 text-[10px]">{kind === "image" ? "图片" : kind === "video" ? "视频" : kind === "audio" ? "音频" : "文本"}</Tag>
                </div>
            </div>
            {loading && (
                <div className="absolute inset-0 flex items-center justify-center bg-white/60 dark:bg-stone-900/60">
                    <Spin size="small" />
                </div>
            )}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-stone-950/0 text-sm font-medium text-white opacity-0 transition group-hover:bg-stone-950/55 group-hover:opacity-100">插入</div>
        </button>
    );
}

function MyAssetsTab({ onInsert }: { onInsert: (payload: InsertAssetPayload) => void }) {
    const { message } = App.useApp();
    const assets = useAssetStore((state) => state.assets);
    const addAsset = useAssetStore((state) => state.addAsset);
    const [keyword, setKeyword] = useState("");
    const [kindFilter, setKindFilter] = useState("all");
    const [category, setCategory] = useState("");
    const [selectedTags, setSelectedTags] = useState<string[]>([]);
    const [page, setPage] = useState(1);
    const [createOpen, setCreateOpen] = useState(false);
    const [createKind, setCreateKind] = useState<"text" | "image" | "video" | "audio">("image");
    const [createTitle, setCreateTitle] = useState("");
    const [createText, setCreateText] = useState("");
    const [createUrl, setCreateUrl] = useState("");
    const [saving, setSaving] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const anonymousInputRef = useRef<HTMLInputElement>(null);
    const [selectedFile, setSelectedFile] = useState<File | null>(null);

    const categories = useMemo(() => Array.from(new Set(assets.flatMap((asset) => asset.category ? [asset.category] : []))), [assets]);
    const tags = useMemo(() => Array.from(new Set(assets.flatMap((asset) => asset.tags || []))), [assets]);

    const filtered = useMemo(() => {
        const query = keyword.trim().toLowerCase();
        return assets
            .filter((a) => a.kind === "text" || a.kind === "image" || a.kind === "video" || a.kind === "audio")
            .filter((a) => kindFilter === "all" || a.kind === kindFilter)
            .filter((a) => !category || a.category === category)
            .filter((a) => !selectedTags.length || selectedTags.some((tag) => (a.tags || []).includes(tag)))
            .filter((a) => !query || [a.title, ...(a.tags || [])].join(" ").toLowerCase().includes(query));
    }, [assets, keyword, kindFilter, category, selectedTags]);

    const visible = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);

    useEffect(() => {
        const maxPage = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
        setPage((v) => Math.min(v, maxPage));
    }, [filtered.length]);

    const handleInsert = (asset: Asset) => {
        if (asset.kind === "text") {
            onInsert({ kind: "text", content: asset.data.content, title: asset.title, assetId: asset.id, source: "asset" });
        } else {
            onInsert(
                asset.kind === "video"
                    ? { kind: "video", url: asset.data.url, storageKey: asset.data.storageKey, title: asset.title, assetId: asset.id, width: asset.data.width, height: asset.data.height, bytes: asset.data.bytes, mimeType: asset.data.mimeType, source: "asset" }
                    : asset.kind === "audio"
                      ? { kind: "audio", url: asset.data.url, storageKey: asset.data.storageKey, title: asset.title, assetId: asset.id, bytes: asset.data.bytes, mimeType: asset.data.mimeType, durationMs: asset.data.durationMs, source: "asset" }
                      : { kind: "image", dataUrl: asset.data.dataUrl, storageKey: asset.data.storageKey, title: asset.title, assetId: asset.id, width: asset.data.width, height: asset.data.height, bytes: asset.data.bytes, mimeType: asset.data.mimeType, source: "asset" },
            );
        }
    };

    const resetCreateForm = () => {
        setCreateTitle("");
        setCreateText("");
        setCreateUrl("");
        setSelectedFile(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
    };

    const createAsset = async () => {
        const title = createTitle.trim();
        if (!title) {
            message.error("请输入素材名称");
            return;
        }
        setSaving(true);
        try {
            if (createKind === "text") {
                const content = createText.trim();
                if (!content) {
                    message.error("请输入文本内容");
                    return;
                }
                addAsset({ kind: "text", title, coverUrl: "", tags: [], source: "素材选择器", data: { content } });
            } else if (createKind === "image") {
                if (!selectedFile && !createUrl.trim()) {
                    message.error("请选择图片或填写图片 URL");
                    return;
                }
                const stored = selectedFile ? await uploadImage(selectedFile) : null;
                addAsset({
                    kind: "image",
                    title,
                    coverUrl: stored?.url || createUrl.trim(),
                    tags: [],
                    source: "素材选择器",
                    data: stored ? { dataUrl: stored.url, storageKey: stored.storageKey, width: stored.width, height: stored.height, bytes: stored.bytes, mimeType: stored.mimeType } : { dataUrl: createUrl.trim(), width: 0, height: 0, bytes: 0, mimeType: "image/*" },
                });
            } else if (createKind === "video") {
                if (!selectedFile && !createUrl.trim()) {
                    message.error("请选择视频或填写视频 URL");
                    return;
                }
                const stored = selectedFile ? await uploadAssetMediaFile(selectedFile, "asset-video") : null;
                addAsset({
                    kind: "video",
                    title,
                    coverUrl: "",
                    tags: [],
                    source: "素材选择器",
                    data: stored
                        ? { url: stored.url, storageKey: stored.storageKey, width: stored.width || 0, height: stored.height || 0, bytes: stored.bytes, mimeType: stored.mimeType }
                        : { url: createUrl.trim(), width: 0, height: 0, bytes: 0, mimeType: "video/mp4" },
                });
            } else {
                if (!selectedFile && !createUrl.trim()) {
                    message.error("请选择音频或填写音频 URL");
                    return;
                }
                const stored = selectedFile ? await uploadAssetMediaFile(selectedFile, "asset-audio") : null;
                addAsset({
                    kind: "audio",
                    title,
                    coverUrl: "",
                    tags: [],
                    source: "素材选择器",
                    data: stored ? { url: stored.url, storageKey: stored.storageKey, bytes: stored.bytes, mimeType: stored.mimeType, durationMs: stored.durationMs } : { url: createUrl.trim(), mimeType: "audio/mpeg" },
                });
            }
            message.success("素材已新增");
            setCreateOpen(false);
            resetCreateForm();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "新增素材失败");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
                <Input
                    className="w-56"
                    size="small"
                    prefix={<Search className="size-3.5 text-stone-400" />}
                    placeholder="搜索素材"
                    value={keyword}
                    allowClear
                    onChange={(e) => {
                        setPage(1);
                        setKeyword(e.target.value);
                    }}
                />
                <div className="flex gap-1.5">
                    {kindOptions.map((opt) => (
                        <Tag.CheckableTag
                            key={opt.value}
                            checked={kindFilter === opt.value}
                            className={cn("prompt-filter-tag", kindFilter === opt.value && "is-active")}
                            onChange={() => {
                                setPage(1);
                                setKindFilter(opt.value);
                            }}
                        >
                            {opt.label}
                        </Tag.CheckableTag>
                    ))}
                </div>
                <Button size="small" icon={<Plus className="size-3.5" />} onClick={() => setCreateOpen(true)}>
                    新增素材
                </Button>
            </div>
            <AssetFilters categories={categories} tags={tags} category={category} selectedTags={selectedTags} onCategoryChange={(value) => { setPage(1); setCategory(value); }} onTagsChange={(values) => { setPage(1); setSelectedTags(values); }} />

            {visible.length ? (
                <div className="grid grid-cols-4 gap-3">
                    {visible.map((asset) => (
                        <PickerCard key={asset.id} title={asset.title} kind={asset.kind} cover={asset.coverUrl || (asset.kind === "image" ? asset.data.dataUrl : "")} onClick={() => handleInsert(asset)} />
                    ))}
                </div>
            ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有素材" className="py-12" />
            )}

            {filtered.length > PAGE_SIZE && (
                <div className="flex justify-center">
                    <Pagination size="small" current={page} pageSize={PAGE_SIZE} total={filtered.length} onChange={setPage} showSizeChanger={false} />
                </div>
            )}
            <Modal
                title="新增素材"
                open={createOpen}
                onCancel={() => {
                    setCreateOpen(false);
                    resetCreateForm();
                }}
                onOk={() => void createAsset()}
                okText="保存"
                confirmLoading={saving}
                destroyOnHidden
            >
                <div className="space-y-3 pt-2">
                    <div className="flex gap-2">
                        {[
                            { value: "image" as const, label: "图片" },
                            { value: "text" as const, label: "文本" },
                            { value: "video" as const, label: "视频" },
                            { value: "audio" as const, label: "音频" },
                        ].map((item) => (
                            <Tag.CheckableTag key={item.value} checked={createKind === item.value} className={cn("prompt-filter-tag", createKind === item.value && "is-active")} onChange={() => setCreateKind(item.value)}>
                                {item.label}
                            </Tag.CheckableTag>
                        ))}
                    </div>
                    <Input value={createTitle} placeholder="素材名称" onChange={(event) => setCreateTitle(event.target.value)} />
                    {createKind === "text" ? (
                        <Input.TextArea value={createText} autoSize={{ minRows: 5, maxRows: 10 }} placeholder="文本内容" onChange={(event) => setCreateText(event.target.value)} />
                    ) : (
                        <div className="space-y-2">
                            <input ref={fileInputRef} type="file" accept={createKind === "image" ? "image/*" : createKind === "video" ? "video/*" : "audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav"} className="hidden" onChange={(event) => setSelectedFile(event.target.files?.[0] || null)} />
                            <input ref={anonymousInputRef} type="file" accept={`${createKind}/*`} className="hidden" onChange={async (event) => {
                                const file = event.target.files?.[0];
                                event.target.value = "";
                                if (!file) return;
                                setSaving(true);
                                try {
                                    setCreateUrl(await uploadAnonymousTemporaryFile(file));
                                    message.success("匿名上传成功，文件将在 7 天后自动删除");
                                    setSelectedFile(null);
                                    if (fileInputRef.current) fileInputRef.current.value = "";
                                } catch (error) {
                                    message.error((error as Error).message);
                                } finally {
                                    setSaving(false);
                                }
                            }} />
                            <Input value={createUrl} placeholder={createKind === "image" ? "图片 URL" : createKind === "video" ? "视频 URL" : "音频 URL"} onChange={(event) => setCreateUrl(event.target.value)} />
                            <div className="grid grid-cols-2">
                                <Button className="!h-8 !min-w-0 !w-full !overflow-hidden !rounded-r-none" icon={<ImagePlus className="size-4" />} onClick={() => fileInputRef.current?.click()}>
                                    <span className="min-w-0 truncate">
                                        {selectedFile ? selectedFile.name : createKind === "image" ? "选择图片" : createKind === "video" ? "选择视频" : "选择音频"}
                                    </span>
                                </Button>
                                <Button className="!h-8 !w-full !rounded-l-none !border-l-0 !whitespace-nowrap" loading={saving} icon={<Upload className="size-4" />} onClick={() => anonymousInputRef.current?.click()}>
                                    匿名公网上传
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            </Modal>
        </div>
    );
}
