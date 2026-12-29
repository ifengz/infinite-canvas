"use client";

import { ArrowRight, ArrowUpRight, Copy, FolderPlus, Menu, Waves } from "lucide-react";
import { type ChangeEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Input, Masonry, Select, Tooltip } from "antd";
import { useInfiniteQuery } from "@tanstack/react-query";
import { nanoid } from "nanoid";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { PromptDetailDialog } from "@/components/prompts/prompt-detail-dialog";
import { useCopyText } from "@/hooks/use-copy-text";
import { MobileNavDrawer, ToolLinkLabel } from "@/components/layout/mobile-nav-drawer";
import { UserStatusActions } from "@/components/layout/user-status-actions";
import { navigationHref, navigationTools } from "@/constant/navigation-tools";
import { ALL_PROMPTS_OPTION, fetchPrompts, type Prompt } from "@/services/api/prompts";
import { uploadAssetMediaFile } from "@/services/file-storage";
import { promptThumbnail, retryImageWithProxy, uploadImage } from "@/services/image-storage";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useAssetStore } from "@/stores/use-asset-store";
import { useUserStore } from "@/stores/use-user-store";
import styles from "./home.module.css";
import { CanvasAssistantComposer } from "./canvas/components/canvas-assistant-composer";
import { useCanvasStore } from "./canvas/stores/use-canvas-store";
import { canvasResourceLabel } from "./canvas/utils/canvas-resource-references";
import {
    MAX_CANVAS_AGENT_SKILLS,
    CanvasNodeType,
    type CanvasAgentConfig,
    type CanvasAgentSkillSelection,
    type CanvasAssistantReference,
    type InsertAssetPayload,
    type PendingAgentAsset,
} from "./canvas/types";


const MASONRY_COLUMNS = { xs: 2, sm: 2, lg: 3, xl: 4 };
const HOME_IMAGE_HANDOFF_KEY = "infinite-canvas:home-image-handoff";
const commerceCategory = "电商创意库";
const commerceTabs = ["全部", "Amazon 主图", "Amazon 副图", "Amazon A+", "独立站 Banner", "产品场景图", "高端产品摄影", "社媒广告", "产品视频"];
const AssetPickerModal = dynamic(() => import("./canvas/components/asset-picker-modal").then((module) => module.AssetPickerModal), { ssr: false });
const galleryTags: Record<string, string[]> = {
    全部: [], 电商产品: ["e-commerce", "ecommerce"], 广告创意: ["ad creative", "ad-creative"],
    海报: ["poster"], 摄影: ["photography"], 插画: ["illustration"],
};

const tools = [
    ...navigationTools.filter(tool => tool.slug === "canvas" || tool.slug === "assets"),
    ...navigationTools.filter(tool => tool.slug !== "canvas" && tool.slug !== "assets"),
];

function wavePath(time: number, amplitude: number, pointer: number) {
    let path = "";
    for (let index = 0; index < 38; index++) {
        const phase = index / 37;
        const angle = time + phase * 1.6;
        const left = amplitude * Math.sin(angle) * 145 + Math.max(0, -pointer) * 120;
        const middle = 775 + 160 * phase + amplitude * Math.sin(angle - 1.7) * 48;
        const right = amplitude * Math.sin(angle - 3.4) * 145 + Math.max(0, pointer) * 120;
        path += `M0 ${255 + 605 * phase + left * .7} C95 ${-95 + 880 * phase + left * 1.5} 155 ${575 - 120 * phase + left} 250 ${665 - 65 * phase + left}`;
        path += `S415 ${middle} 500 ${middle} S660 ${645 - 100 * phase + right} 750 ${560 - 55 * phase + right}`;
        path += `S925 ${850 - 450 * phase + right * 1.5} 1000 ${175 + 625 * phase + right * .7}`;
    }
    return path;
}

const restingWave = wavePath(0, 0, 0);
const WaveBackground = memo(function WaveBackground({ moving }: { moving: boolean }) {
    const pathRef = useRef<SVGPathElement>(null);
    useEffect(() => {
        if (!moving) return;
        const path = pathRef.current!;
        const hero = path.ownerSVGElement!.parentElement!;
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
        let time = 0, amplitude = 0, pointer = 0, target = 0, last = 0, frame = 0;
        const draw = (now: number) => {
            frame = requestAnimationFrame(draw);
            if (now - last < 30) return;
            time += Math.min(60, now - last) * .0012;
            last = now;
            const strength = reduced.matches ? .15 : hero.matches(":focus-within") ? .28 : 1;
            amplitude += (strength - amplitude) * .09;
            pointer += (target * strength - pointer) * .11;
            path.setAttribute("d", wavePath(time, amplitude, pointer));
        };
        const follow = (event: PointerEvent) => {
            if (event.pointerType !== "mouse") return;
            const bounds = hero.getBoundingClientRect();
            target = ((event.clientX - bounds.left) / bounds.width * 2 - 1) * (event.clientY - bounds.top) / bounds.height;
        };
        const leave = () => { target = 0; };
        const observer = new IntersectionObserver(([entry]) => {
            cancelAnimationFrame(frame);
            if (entry.isIntersecting) frame = requestAnimationFrame(draw);
        });
        observer.observe(hero);
        hero.addEventListener("pointermove", follow);
        hero.addEventListener("pointerleave", leave);
        return () => {
            observer.disconnect();
            cancelAnimationFrame(frame);
            hero.removeEventListener("pointermove", follow);
            hero.removeEventListener("pointerleave", leave);
            path.setAttribute("d", restingWave);
        };
    }, [moving]);
    return (
        <svg aria-hidden="true" className={styles.waves} data-moving={moving} viewBox="0 0 1000 1000" preserveAspectRatio="none" fill="none" stroke="currentColor" strokeWidth="0.68">
            <path ref={pathRef} vectorEffect="non-scaling-stroke" d={restingWave} />
        </svg>
    );
});

type HomeImageHandoff = {
    prompt: string;
    references: Array<{ name: string; dataUrl: string; storageKey?: string; mimeType?: string }>;
};

function toPendingAgentAsset(payload: InsertAssetPayload, label: string): PendingAgentAsset {
    const nodeId = nanoid();
    let reference: CanvasAssistantReference;
    if (payload.kind === "text") {
        reference = { id: nodeId, type: CanvasNodeType.Text, title: payload.title, label, text: payload.content };
    } else {
        const common = { id: nodeId, title: payload.title, label, storageKey: payload.storageKey, mimeType: payload.mimeType };
        if (payload.kind === "image") reference = { ...common, type: CanvasNodeType.Image, dataUrl: payload.dataUrl };
        else if (payload.kind === "video") reference = { ...common, type: CanvasNodeType.Video, url: payload.url };
        else reference = { ...common, type: CanvasNodeType.Audio, url: payload.url };
    }
    return { nodeId, payload, reference };
}

const HomeCollection = memo(function HomeCollection({ library, onApply }: { library: boolean; onApply: (item: Prompt) => void }) {
    const { message } = App.useApp();
    const copyText = useCopyText();
    const signedIn = useUserStore(state => Boolean(state.user));
    const addAsset = useAssetStore(state => state.addAsset);
    const [tab, setTab] = useState(ALL_PROMPTS_OPTION);
    const [keyword, setKeyword] = useState("");
    const [category, setCategory] = useState(ALL_PROMPTS_OPTION);
    const [tags, setTags] = useState<string[]>([]);
    const [material, setMaterial] = useState(ALL_PROMPTS_OPTION);
    const [selected, setSelected] = useState<Prompt | null>(null);
    const [failedCovers, setFailedCovers] = useState(new Set<string>());
    const [layoutCount, setLayoutCount] = useState(0);
    const sectionRef = useRef<HTMLElement>(null);
    const moreRef = useRef<HTMLButtonElement>(null);
    const group = library && tab !== ALL_PROMPTS_OPTION;
    const featuredFirst = !library && tab === ALL_PROMPTS_OPTION;
    const { data, isPending, isError, hasNextPage, isFetching, fetchNextPage, refetch } = useInfiniteQuery({
        queryKey: ["home-collection", library, tab, keyword, category, tags],
        initialPageParam: featuredFirst ? 0 : 1,
        queryFn: ({ pageParam }) => fetchPrompts({
            page: Math.max(1, pageParam),
            pageSize: group ? 100 : pageParam === 0 ? 16 : 24,
            keyword,
            category: group ? commerceCategory : category,
            exclude: library ? undefined : commerceCategory,
            type: library ? undefined : "gallery",
            tag: library ? (group ? [tab] : tags) : pageParam === 0 ? [...galleryTags.电商产品, ...galleryTags.广告创意] : galleryTags[tab],
        }),
        getNextPageParam: (last, pages, page) => {
            if (page === 0) return 1;
            const loaded = pages.slice(featuredFirst ? 1 : 0).reduce((sum, part) => sum + part.items.length, 0);
            return last.items.length && loaded < last.total ? page + 1 : undefined;
        },
        staleTime: 60_000,
        retry: 1,
    });
    const first = data?.pages[0];
    const tabs = !library ? Object.keys(galleryTags) : group || first?.categories.includes(commerceCategory) ? commerceTabs : [ALL_PROMPTS_OPTION];
    const items = useMemo(() => {
        const seen = new Set<string>();
        return (data?.pages.flatMap(page => page.items) || []).filter(item => {
            const key = library ? item.id : promptThumbnail(item.coverUrl, 512);
            if (!key || seen.has(key) || failedCovers.has(key)) return false;
            seen.add(key);
            return true;
        });
    }, [data, library, failedCovers]);
    const materials = group ? [...new Set(items.map(item => item.tags[1]).filter(Boolean))] : [];
    const shown = material === ALL_PROMPTS_OPTION ? items : items.filter(item => item.tags[1] === material);
    const masonryItems = useMemo(() => items.map(item => ({ key: item.id, data: item })), [items]);
    const lastVisible = items.at(-1);
    const autoLoad = library || !data || data.pages.length < 3 || data.pages.slice(-3).some(page => lastVisible && page.items.includes(lastVisible));
    const noCovers = !library && !items.length && data?.pages.some(page => page.items.length > 0);

    useEffect(() => {
        const section = sectionRef.current;
        if (section && section.getBoundingClientRect().top < 72) section.scrollIntoView();
    }, []);

    useEffect(() => {
        if (!autoLoad || !moreRef.current || isFetching || isError || (!library && items.length && layoutCount !== items.length)) return;
        const observer = new IntersectionObserver(([entry]) => {
            if (entry.isIntersecting) void fetchNextPage();
        }, { rootMargin: "320px" });
        observer.observe(moreRef.current);
        return () => observer.disconnect();
    }, [autoLoad, hasNextPage, isFetching, isError, fetchNextPage, library, items.length, layoutCount]);

    const save = (item: Prompt) => {
        addAsset({ kind: "text", title: item.title, coverUrl: item.coverUrl, tags: item.tags, source: item.category, data: { content: item.prompt }, metadata: { source: "prompt-library", promptId: item.id, githubUrl: item.githubUrl } });
        message.success("已加入我的素材");
    };
    const options = (values: string[]) => values.map(value => ({ value, label: value }));
    const title = library ? "提示词库" : "灵感画廊";

    return (
        <section ref={sectionRef} aria-label={title} className="mx-auto mb-20 w-[90%] max-w-[1600px] scroll-mt-18 pt-2">
            <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
                <h2 className="text-xl font-semibold">{title}</h2>
                <div className="order-last flex w-full gap-5 overflow-x-auto whitespace-nowrap text-muted-foreground [scrollbar-width:none] xl:order-none xl:w-auto">
                    {tabs.map(name => (
                        <button key={name} type="button" aria-pressed={tab === name} className="cursor-pointer border-b-2 border-transparent py-1 hover:text-foreground aria-pressed:border-current aria-pressed:font-semibold aria-pressed:text-foreground!" onClick={() => {
                            setTab(name);
                            setCategory(ALL_PROMPTS_OPTION);
                            setTags([]);
                            setMaterial(ALL_PROMPTS_OPTION);
                        }}>{name}</button>
                    ))}
                </div>
                <a href={library ? "#gallery" : "#prompts"} className="ml-auto inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">{library ? "灵感画廊" : "提示词库"} <ArrowRight className="size-4" /></a>
            </div>
            {library && <div className="mb-5 flex flex-wrap items-center gap-3">
                <Input.Search aria-label="搜索提示词" allowClear placeholder="搜索标题或提示词" className="min-w-48 flex-1" onSearch={text => { setKeyword(text.trim()); setMaterial(ALL_PROMPTS_OPTION); }} />
                {group ? (
                    <Select aria-label="材质" className="w-40" value={material} onChange={setMaterial} options={[{ value: ALL_PROMPTS_OPTION, label: "全部材质" }, ...options(materials)]} />
                ) : <>
                    <Select aria-label="提示词来源" className="w-40" value={category} onChange={value => { setCategory(value); setTags([]); }} options={[{ value: ALL_PROMPTS_OPTION, label: "全部来源" }, ...options(first?.categories || [])]} />
                    <Select aria-label="标签" placeholder="标签" mode="multiple" allowClear maxTagCount={1} className="min-w-36 flex-1" value={tags} onChange={setTags} options={options(first?.tags || [])} />
                </>}
                {first && <span className="text-xs text-muted-foreground">{material === ALL_PROMPTS_OPTION ? first.total : shown.length} 条</span>}
            </div>}
            {isPending ? (
                <div aria-busy="true" className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4">
                    {[0, 1, 2, 3].map(index => <div key={index} className="aspect-square rounded-lg bg-muted motion-safe:animate-pulse" />)}
                </div>
            ) : library ? (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {shown.map(item => (
                        <article key={item.id} className="flex min-w-0 flex-col rounded-lg border border-border p-4">
                            <button type="button" className="flex-1 cursor-pointer text-left" onClick={() => setSelected(item)}>
                                <h3 className="truncate text-sm font-semibold">{item.title || item.prompt}</h3>
                                <p className="mt-2 line-clamp-3 text-sm leading-6 text-muted-foreground">{item.prompt}</p>
                            </button>
                            <div className="mt-4 flex items-center gap-2">
                                <span className="mr-auto truncate text-xs text-muted-foreground">{item.tags.slice(0, 2).join(" · ")}</span>
                                <Button type="text" size="small" title="复制提示词" aria-label="复制提示词" icon={<Copy className="size-4" />} onClick={() => copyText(item.prompt, "提示词已复制")} />
                                {signedIn && <Button type="text" size="small" title="加入我的素材" aria-label="加入我的素材" icon={<FolderPlus className="size-4" />} onClick={() => save(item)} />}
                                <Button size="small" onClick={() => onApply(item)}>套用</Button>
                            </div>
                        </article>
                    ))}
                </div>
            ) : (
                <Masonry columns={MASONRY_COLUMNS} gutter={16} styles={{ item: { transitionProperty: "opacity" } }} fresh items={masonryItems} onLayoutChange={layout => setLayoutCount(layout.length)} itemRender={({ data: item, index }) => (
                    <article className="group relative overflow-hidden rounded-lg bg-muted">
                        <button type="button" className="block w-full cursor-zoom-in text-left" aria-label={item.title || "查看提示词"} onClick={() => setSelected(item)}>
                            <img src={promptThumbnail(item.coverUrl, 512)} alt={item.title} loading={index < 6 ? "eager" : "lazy"} fetchPriority={index < 4 ? "high" : "auto"} decoding="async" referrerPolicy="no-referrer" style={{ aspectRatio: "auto 4 / 5" }} className="block h-auto w-full motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-[1.025]" onError={event => {
                                if (!retryImageWithProxy(event.currentTarget, item.coverUrl)) setFailedCovers(current => new Set(current).add(promptThumbnail(item.coverUrl, 512)));
                            }} />
                        </button>
                        <button type="button" className="absolute right-3 bottom-3 cursor-pointer rounded-md bg-background px-3 py-1.5 text-xs opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100" onClick={() => onApply(item)}>套用提示词</button>
                    </article>
                )} />
            )}
            {(isError || (noCovers && !isFetching && !hasNextPage)) && <Button onClick={() => { setFailedCovers(new Set()); void refetch(); }}>加载失败，重试</Button>}
            {!isError && hasNextPage ? (
                <button ref={moreRef} type="button" className="mx-auto mt-6 block cursor-pointer text-sm text-muted-foreground" disabled={isFetching} onClick={() => void fetchNextPage()}>{isFetching ? "正在加载更多…" : "加载更多"}</button>
            ) : !isPending && !isError && !noCovers && !shown.length && <p className="py-8 text-sm text-muted-foreground" role="status">没有匹配的内容</p>}
            {library && <a href="https://prompts.tdeh.top/" target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">提示词仓库 <ArrowUpRight className="size-4" /></a>}
            <PromptDetailDialog prompt={selected} onClose={() => setSelected(null)} onCopy={text => copyText(text, "提示词已复制")} onSaveAsset={signedIn ? save : undefined} />
        </section>
    );
});

export default function IndexPage() {
    const { message, modal } = App.useApp();
    const router = useRouter();
    const ready = useUserStore((state) => state.isReady);
    const signedIn = useUserStore((state) => !!state.user);
    const effectiveConfig = useEffectiveConfig();
    const createProject = useCanvasStore((state) => state.createProject);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const [mobileOpen, setMobileOpen] = useState(false);
    const [moving, setMoving] = useState(false);
    const waveLabel = moving ? "暂停波浪流动" : "开启波浪流动";
    const [view, setView] = useState<"home" | "gallery" | "prompts">();
    const library = view === "prompts";
    const [prompt, setPrompt] = useState("");
    const [pendingAssets, setPendingAssets] = useState<PendingAgentAsset[]>([]);
    const [selectedSkills, setSelectedSkills] = useState<CanvasAgentSkillSelection[]>([]);
    const [assetPickerOpen, setAssetPickerOpen] = useState<boolean>();
    const [submitting, setSubmitting] = useState(false);
    const [submitTarget, setSubmitTarget] = useState<"canvas" | "image">("canvas");
    const [agentConfig, setAgentConfig] = useState<CanvasAgentConfig>(() => ({
        textApiMode: "chat",
        autoGenerateMedia: false,
        imageQuality: effectiveConfig.quality,
        imageSize: effectiveConfig.size,
        videoQuality: effectiveConfig.vquality,
        videoSize: effectiveConfig.videoSize,
    }));
    const uploadInputRef = useRef<HTMLInputElement>(null);
    const composerRef = useRef<HTMLDivElement>(null);
    const appliedPrompt = useRef("");
    const draft = useRef(prompt);
    const pendingAssetCountsRef = useRef<Record<InsertAssetPayload["kind"], number>>({ text: 0, image: 0, video: 0, audio: 0 });

    useEffect(() => {
        const syncView = () => {
            const hash = window.location.hash;
            setView(hash === "#prompts" ? "prompts" : hash === "#gallery" ? "gallery" : "home");
        };
        syncView();
        window.addEventListener("hashchange", syncView);
        window.addEventListener("popstate", syncView);
        return () => {
            window.removeEventListener("hashchange", syncView);
            window.removeEventListener("popstate", syncView);
        };
    }, []);

    useEffect(() => { draft.current = prompt; }, [prompt]);

    const applyTemplate = useCallback((item: Prompt) => {
        if (!signedIn) return router.push("/login");
        const labels = pendingAssets.map(asset => asset.reference.label).join(" ");
        const apply = () => {
            appliedPrompt.current = [labels, item.prompt].filter(Boolean).join(" ");
            setPrompt(appliedPrompt.current);
            if (item.tags.includes("产品视频")) setSubmitTarget("canvas");
            composerRef.current?.querySelector<HTMLElement>("[contenteditable]")?.focus({ preventScroll: true });
            composerRef.current?.scrollIntoView({ block: "center" });
        };
        if (draft.current.trim() && draft.current.trim() !== labels && draft.current !== appliedPrompt.current) {
            modal.confirm({ title: "用模板替换当前提示词？", content: "已添加的素材会保留。", okText: "替换", onOk: apply });
        } else apply();
    }, [modal, pendingAssets, router, signedIn]);

    const addPendingAsset = (payload: InsertAssetPayload) => {
        const asset = toPendingAgentAsset(payload, canvasResourceLabel(payload.kind, pendingAssetCountsRef.current[payload.kind]++));
        setPendingAssets((current) => [...current, asset]);
        setPrompt((current) => `${current}${current.endsWith(" ") ? "" : " "}${asset.reference.label} `);
    };

    const uploadFile = async (file: File) => {
        try {
            if (file.type.startsWith("image/")) {
                const uploaded = await uploadImage(file);
                addPendingAsset({ kind: "image", dataUrl: uploaded.url, title: file.name, ...uploaded });
            } else if (file.type.startsWith("video/") || file.type.startsWith("audio/")) {
                const uploaded = await uploadAssetMediaFile(file);
                if (file.type.startsWith("video/")) addPendingAsset({ kind: "video", title: file.name, ...uploaded });
                else addPendingAsset({ kind: "audio", title: file.name, ...uploaded });
            } else {
                throw new Error("仅支持图片、视频和音频文件");
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : "素材上传失败");
        }
    };

    const onUploadInputChange = (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void uploadFile(file);
    };

    const submit = (nextPrompt = prompt, referenceIds = pendingAssets.map((asset) => asset.nodeId)) => {
        const text = nextPrompt.trim();
        if (!text || submitting) return;
        const selectedAssets = pendingAssets.filter((asset) => referenceIds.includes(asset.nodeId));
        if (submitTarget === "image") {
            const labels = pendingAssets.map((asset) => asset.reference.label?.replace(/^@/, "") || "").filter(Boolean);
            const labelPattern = labels.length ? new RegExp(`@?(?:${labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g") : null;
            const imagePrompt = (labelPattern ? text.replace(labelPattern, "") : text).replace(/\s+/g, " ").trim();
            if (!imagePrompt) {
                message.warning("请输入生图提示词");
                return;
            }
            const images = selectedAssets.flatMap((asset) => asset.payload.kind === "image" ? [asset.payload] : []);
            if (images.length < selectedAssets.length) message.warning("生图仅支持图片素材，其余素材已忽略");
            const handoff: HomeImageHandoff = {
                prompt: imagePrompt,
                references: images.map((payload) => ({ name: payload.title, dataUrl: payload.dataUrl || "", storageKey: payload.storageKey, mimeType: payload.mimeType })),
            };
            try {
                sessionStorage.setItem(HOME_IMAGE_HANDOFF_KEY, JSON.stringify(handoff));
            } catch {
                message.error("传递生图参数失败，请重试");
                return;
            }
            setSubmitting(true);
            router.push("/image");
            return;
        }
        if (!hydrated) {
            message.info("画布数据正在加载，请稍后再试");
            return;
        }
        setSubmitting(true);
        const titles = new Set(useCanvasStore.getState().projects.map(({ title }) => title));
        let title = "无限画布";
        for (let i = 1; titles.has(title); i++) title = `无限画布 ${i}`;
        const projectId = createProject(title, {
            agentConfig,
            pendingAgentRequest: { prompt: text, assets: selectedAssets, skills: selectedSkills },
        });
        router.push(`/canvas/${projectId}`);
    };

    const selectSkill = (skill: CanvasAgentSkillSelection) => {
        const existingIndex = selectedSkills.findIndex((selected) => selected.id === skill.id && selected.source === skill.source);
        if (existingIndex >= 0) return setSelectedSkills(selectedSkills.map((selected, index) => index === existingIndex ? skill : selected));
        if (selectedSkills.length >= MAX_CANVAS_AGENT_SKILLS) return void message.warning(`最多选择 ${MAX_CANVAS_AGENT_SKILLS} 个 Skill`);
        setSelectedSkills([...selectedSkills, skill]);
    };

    return (
        <main className="relative h-full overflow-x-hidden overflow-y-auto bg-background text-foreground">
            <header className="sticky top-0 z-10 flex h-16 items-center gap-3 bg-background px-5 md:h-18 md:px-[5%] lg:gap-8">
                <a href="#home" aria-label="无限画布首页" className={`${styles.logo} size-7 shrink-0`} />
                <button type="button" className="lg:hidden" aria-label="打开导航" onClick={() => setMobileOpen(true)}><Menu className="size-5" /></button>
                <nav aria-label="主导航" className="hidden items-center gap-3 text-sm whitespace-nowrap text-muted-foreground lg:flex lg:gap-6">
                    <a href="#home" className="hover:text-foreground aria-[current=page]:font-semibold aria-[current=page]:text-foreground!" aria-current={view === "home" ? "page" : undefined}>首页</a>
                    {tools.map(tool => tool.slug === "gallery" || tool.slug === "prompts" ? (
                        <a key={tool.slug} href={navigationHref(tool.slug)} className="hover:text-foreground aria-[current=page]:font-semibold aria-[current=page]:text-foreground!" aria-current={view === tool.slug ? "page" : undefined}>{tool.label}</a>
                    ) : <Link key={tool.slug} href={navigationHref(tool.slug)} className="hover:text-foreground"><ToolLinkLabel label={tool.label} /></Link>)}
                </nav>
                <div className="ml-auto flex items-center gap-2">
                    <Tooltip title={waveLabel} placement="bottom">
                        <button type="button" className="grid size-8 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground" aria-label={waveLabel} aria-pressed={moving} onClick={() => setMoving(value => !value)}><Waves className="size-4" /></button>
                    </Tooltip>
                    <UserStatusActions showVersionAndGitHub={false} />
                </div>
            </header>
            <MobileNavDrawer open={mobileOpen} activeToolSlug={view === "home" ? undefined : view} onClose={() => setMobileOpen(false)} />
            <section id="home" className={`${styles.hero} relative flex scroll-mt-18 flex-col items-center justify-center gap-8 px-4 py-10`} aria-busy={!ready}>
                    <WaveBackground moving={moving} />
                    <h1 className="relative flex items-center gap-3 text-2xl font-bold sm:text-3xl">
                        <span className={`${styles.logo} size-8`} aria-hidden="true" />无限画布
                    </h1>
                    {ready && !signedIn && (
                            <Link href="/login" className="group inline-flex items-center gap-3 rounded-lg bg-primary! px-6 py-3 text-base font-medium text-primary-foreground!">
                                登录开始创作 <ArrowRight className="size-5 motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />
                            </Link>
                    )}
                    {ready && signedIn && <div ref={composerRef} className={`${styles.composer} relative w-full max-w-[760px] rounded-[18px] border border-border bg-background px-3 py-4 sm:px-5`}>
                        <div className="mb-4 flex gap-5 px-1 text-sm text-muted-foreground">
                            {(["canvas", "image"] as const).map(mode => (
                                <button key={mode} type="button" aria-pressed={submitTarget === mode} onClick={() => setSubmitTarget(mode)} className="cursor-pointer border-b-2 border-transparent pb-1.5 hover:text-foreground aria-pressed:border-current aria-pressed:font-semibold aria-pressed:text-foreground!">
                                    {mode === "canvas" ? "画布 Agent" : "直接生图"}
                                </button>
                            ))}
                        </div>
                        <CanvasAssistantComposer
                            homeMode={submitTarget}
                            prompt={prompt}
                            isRunning={false}
                            references={pendingAssets.map((asset) => asset.reference)}
                            selectedSkills={submitTarget === "image" ? [] : selectedSkills}
                            agentConfig={submitTarget === "canvas" ? agentConfig : { ...agentConfig, imageQuality: effectiveConfig.quality, imageSize: effectiveConfig.size }}
                            onAgentConfigChange={(patch) => {
                                if (submitTarget === "canvas") return setAgentConfig(current => ({ ...current, ...patch }));
                                const { updateConfig } = useConfigStore.getState();
                                if (patch.imageQuality) updateConfig("quality", patch.imageQuality);
                                if (patch.imageSize) updateConfig("size", patch.imageSize);
                            }}
                            onPromptChange={setPrompt}
                            onReferenceIdsChange={(ids) => setPendingAssets((current) => current.filter((asset) => ids.includes(asset.nodeId)))}
                            onSkillSelect={submitTarget === "canvas" ? selectSkill : undefined}
                            onSkillRemove={submitTarget === "canvas" ? (id, source) => setSelectedSkills((current) => current.filter((skill) => skill.id !== id || skill.source !== source)) : undefined}
                            onSubmit={submit}
                            onOpenUpload={() => uploadInputRef.current?.click()}
                            onOpenAssets={() => setAssetPickerOpen(true)}
                            onPasteImage={(file) => void uploadFile(file)}
                        />
                    </div>}
                    <input ref={uploadInputRef} hidden type="file" accept="image/*,video/*,audio/*" onChange={onUploadInputChange} />
            </section>
            {view && <HomeCollection key={view} library={library} onApply={applyTemplate} />}
            {assetPickerOpen !== undefined && <AssetPickerModal
                open={assetPickerOpen}
                defaultTab="my-assets"
                onInsert={(payload) => {
                    addPendingAsset(payload);
                    setAssetPickerOpen(false);
                }}
                onClose={() => setAssetPickerOpen(false)}
            />}
        </main>
    );
}
