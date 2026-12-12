"use client";

import { ArrowRight, ArrowUpRight, Menu, Waves } from "lucide-react";
import { type ChangeEvent, type UIEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Image, Masonry, Tag, Tooltip } from "antd";
import { useQuery } from "@tanstack/react-query";
import { nanoid } from "nanoid";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { usePromptList } from "@/components/prompts/use-prompt-list";
import { MobileNavDrawer } from "@/components/layout/mobile-nav-drawer";
import { UserStatusActions } from "@/components/layout/user-status-actions";
import { navigationTools } from "@/constant/navigation-tools";
import { ALL_PROMPTS_OPTION, fetchPrompts, type Prompt } from "@/services/api/prompts";
import { uploadAssetMediaFile } from "@/services/file-storage";
import { promptThumbnail, retryImageWithProxy, uploadImage } from "@/services/image-storage";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import styles from "./home.module.css";
import { AssetPickerModal } from "./canvas/components/asset-picker-modal";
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


const MASONRY_COLUMNS = { xs: 1, sm: 2, lg: 3, xl: 4 };
const HOME_IMAGE_HANDOFF_KEY = "infinite-canvas:home-image-handoff";
const galleryTabs = ["精选", "Amazon 主图", "Amazon 副图", "Amazon A+", "独立站 Banner", "产品场景图", "高端产品摄影", "社媒广告", "产品视频", ALL_PROMPTS_OPTION];
const tools = [
    ...navigationTools.filter(tool => tool.slug === "canvas" || tool.slug === "assets"),
    ...navigationTools.filter(tool => tool.slug !== "canvas" && tool.slug !== "assets"),
];

const WaveBackground = memo(function WaveBackground() {
    return (
        <svg aria-hidden="true" className={styles.waves} viewBox="0 0 1000 1000" preserveAspectRatio="none" fill="none" stroke="currentColor" strokeWidth="0.68">
            {Array.from({ length: 38 }, (_, index) => {
                const phase = index / 37;
                return <path key={index} vectorEffect="non-scaling-stroke" d={`M0 ${260 + 610 * phase} C170 ${-10 + 860 * phase} 170 ${930 - 350 * phase} 460 650 M1000 ${160 + 620 * phase} C860 ${940 - 610 * phase} 790 ${160 + 580 * phase} 560 500`} />;
            })}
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

function HomePromptCard({ item, priority, onOpen }: { item: Prompt; priority: boolean; onOpen: () => void }) {
    const imgRef = useRef<HTMLImageElement>(null);
    const [imageState, setImageState] = useState<"loading" | "loaded" | "failed">(item.coverUrl ? "loading" : "failed");

    useEffect(() => {
        const img = imgRef.current;
        if (img?.complete && img.naturalWidth) setImageState("loaded");
    }, [item.coverUrl]);

    return (
        <article className="group relative w-full overflow-hidden border border-stone-200 bg-stone-100 dark:border-stone-800 dark:bg-stone-900">
            <button
                type="button"
                onClick={onOpen}
                className={`block w-full cursor-pointer text-left ${imageState === "loading" ? "aspect-[3/4]" : imageState === "failed" ? "aspect-[4/3]" : ""}`}
            >
                {item.coverUrl && imageState !== "failed" ? (
                    <img
                        ref={imgRef}
                        src={promptThumbnail(item.coverUrl, 512)}
                        alt={item.title}
                        loading={priority ? "eager" : "lazy"}
                        fetchPriority={priority ? "high" : "low"}
                        onLoad={() => setImageState("loaded")}
                        decoding="async"
                        referrerPolicy="no-referrer"
                        onError={(event) => {
                            if (!retryImageWithProxy(event.currentTarget, item.coverUrl)) setImageState("failed");
                        }}
                        className={`block h-auto w-full transition-transform duration-500 group-hover:scale-[1.03] ${imageState === "loading" ? "opacity-0" : "opacity-100"}`}
                    />
                ) : null}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/35 to-transparent p-4 text-white">
                    <div className="mb-2 flex flex-wrap gap-1.5">
                        {item.tags.slice(0, 2).map((tag) => (
                            <Tag key={tag} variant="filled" className="m-0 bg-white/15 text-[11px] text-white backdrop-blur">
                                {tag}
                            </Tag>
                        ))}
                    </div>
                    <h3 className="text-sm font-medium">{item.title}</h3>
                    <p className="mt-1 line-clamp-2 text-xs leading-5 text-white/75">{item.prompt}</p>
                </div>
            </button>
        </article>
    );
}

export default function IndexPage() {
    const { message, modal } = App.useApp();
    const router = useRouter();
    const ready = useUserStore((state) => state.isReady);
    const signedIn = useUserStore((state) => !!state.user);
    const effectiveConfig = useEffectiveConfig();
    const createProject = useCanvasStore((state) => state.createProject);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const [mobileOpen, setMobileOpen] = useState(false);
    const [showWaves, setShowWaves] = useState(true);
    const waveLabel = showWaves ? "隐藏波浪背景" : "显示波浪背景";
    const [gallery, setGallery] = useState("精选");
    const [material, setMaterial] = useState("通用");
    const browseAll = gallery === ALL_PROMPTS_OPTION;
    const commerce = useQuery({
        queryKey: ["commerce-prompts", gallery],
        queryFn: () => fetchPrompts({ category: "电商创意库", tag: [gallery], pageSize: 500 }),
        enabled: !browseAll,
    });
    const hasCommerce = commerce.data?.categories.includes("电商创意库") ?? true;
    const all = browseAll || !hasCommerce;
    const templates = commerce.data?.items || [];
    const materials = [...new Set(templates.map(item => item.tags[1]).filter(Boolean))];
    const designs = gallery === "精选"
        ? [...templates].sort((left, right) => (left.tags[3] || "").localeCompare(right.tags[3] || ""))
        : templates.filter(item => item.tags[1] === material);
    const { query: promptsQuery, items: promptShowcase } = usePromptList({ keyword: "", tags: [], category: ALL_PROMPTS_OPTION, enabled: all });
    const masonryItems = useMemo(() => promptShowcase.map((item) => ({ key: item.id, data: item })), [promptShowcase]);
    const previewItems = useMemo(() => promptShowcase.map((item) => ({ src: item.coverUrl, alt: item.title })), [promptShowcase]);
    const [previewIndex, setPreviewIndex] = useState(0);
    const [previewOpen, setPreviewOpen] = useState(false);
    const renderPromptCard = useCallback(
        ({ data, index }: { data: Prompt; index: number }) => (
            <HomePromptCard
                item={data}
                priority={index < 6}
                onOpen={() => {
                    setPreviewIndex(index);
                    setPreviewOpen(true);
                }}
            />
        ),
        [],
    );
    const [prompt, setPrompt] = useState("");
    const [pendingAssets, setPendingAssets] = useState<PendingAgentAsset[]>([]);
    const [selectedSkills, setSelectedSkills] = useState<CanvasAgentSkillSelection[]>([]);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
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
    const pendingAssetCountsRef = useRef<Record<InsertAssetPayload["kind"], number>>({ text: 0, image: 0, video: 0, audio: 0 });

    useEffect(() => {
        if (promptsQuery.isError) message.error(promptsQuery.error instanceof Error ? promptsQuery.error.message : "获取提示词失败");
    }, [message, promptsQuery.error, promptsQuery.isError]);

    const loadMorePrompts = (event: UIEvent<HTMLElement>) => {
        const target = event.currentTarget;
        if (all && promptsQuery.hasNextPage && !promptsQuery.isFetchingNextPage && target.scrollTop + target.clientHeight >= target.scrollHeight - 120) {
            void promptsQuery.fetchNextPage();
        }
    };

    const applyTemplate = (item: Prompt) => {
        if (!signedIn) return router.push("/login");
        const labels = pendingAssets.map(asset => asset.reference.label).join(" ");
        const apply = () => {
            appliedPrompt.current = [labels, item.prompt].filter(Boolean).join(" ");
            setPrompt(appliedPrompt.current);
            if (item.tags.includes("产品视频")) setSubmitTarget("canvas");
            composerRef.current?.querySelector<HTMLElement>("[contenteditable]")?.focus({ preventScroll: true });
            composerRef.current?.scrollIntoView({ block: "center" });
        };
        if (prompt.trim() && prompt.trim() !== labels && prompt !== appliedPrompt.current) {
            modal.confirm({ title: "用模板替换当前提示词？", content: "已添加的素材会保留。", okText: "替换", onOk: apply });
        } else apply();
    };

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
        <main onScroll={loadMorePrompts} className="relative h-full overflow-x-hidden overflow-y-auto bg-background text-foreground">
            <header className="flex h-16 items-center gap-4 px-5 md:h-18 md:px-[3.6%] lg:gap-9">
                <Link href="/" aria-label="无限画布首页" className={`${styles.logo} size-7`} />
                <button type="button" className="md:hidden" aria-label="打开导航" onClick={() => setMobileOpen(true)}><Menu className="size-5" /></button>
                <nav aria-label="主导航" className="hidden items-center gap-4 text-sm text-muted-foreground md:flex lg:gap-6">
                    <Link href="/" className="font-medium text-foreground" aria-current="page">首页</Link>
                    {tools.map(tool => <Link key={tool.slug} href={`/${tool.slug}`} className="hover:text-foreground">{tool.label}</Link>)}
                </nav>
                <div className="ml-auto flex items-center gap-2">
                    <Tooltip title={waveLabel} placement="bottom">
                        <button type="button" className="grid size-8 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={waveLabel} aria-pressed={showWaves} onClick={() => setShowWaves(value => !value)}><Waves className="size-4" /></button>
                    </Tooltip>
                    <UserStatusActions showVersionAndGitHub={false} />
                </div>
            </header>
            <MobileNavDrawer open={mobileOpen} onClose={() => setMobileOpen(false)} />
            <section className={`${styles.hero} relative flex flex-col items-center justify-center gap-8 px-4 py-10`} aria-busy={!ready}>
                    {showWaves && <WaveBackground />}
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
                                <button key={mode} type="button" aria-pressed={submitTarget === mode} onClick={() => setSubmitTarget(mode)} className="cursor-pointer border-b-2 border-transparent pb-1.5 hover:text-foreground aria-pressed:border-current aria-pressed:font-semibold">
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
            <section aria-label="灵感画廊" className="mx-auto mb-20 w-[90%] max-w-[1600px] pt-2">
                <div className="mb-4 flex flex-wrap items-center gap-x-7 gap-y-3 text-[13px]">
                    <h2 className="text-xl font-semibold">灵感画廊</h2>
                    {hasCommerce && <div className="order-last flex w-full gap-5 overflow-x-auto whitespace-nowrap text-muted-foreground [scrollbar-width:none] xl:order-none xl:w-auto">
                        {galleryTabs.map(tab => (
                            <button key={tab} type="button" aria-pressed={gallery === tab} className="cursor-pointer py-1 hover:text-foreground aria-pressed:font-medium aria-pressed:text-foreground" onClick={() => { setGallery(tab); setMaterial("通用"); }}>
                                {tab}
                            </button>
                        ))}
                    </div>}
                    <Link href="/prompts" className="ml-auto inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">提示词库 <ArrowUpRight className="size-4" /></Link>
                </div>
                {!all && gallery !== "精选" && materials.length > 0 && (
                    <div className="mb-4 flex items-center gap-5 overflow-x-auto text-xs whitespace-nowrap text-muted-foreground">
                        <span>{templates.length} 套</span>
                        {materials.map(name => <button type="button" key={name} className="cursor-pointer py-1 hover:text-foreground aria-pressed:font-semibold aria-pressed:text-foreground" aria-pressed={material === name} onClick={() => setMaterial(name)}>{name}</button>)}
                    </div>
                )}
                {!all ? (
                    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-busy={commerce.isPending}>
                        {designs.map(item => (
                            <button type="button" key={item.id} className="group min-w-0 cursor-pointer text-left" onClick={() => applyTemplate(item)}>
                                <span className="relative block aspect-[1.07] overflow-hidden rounded-lg bg-muted ring-1 ring-border/40 ring-inset">
                                    <img className="size-full object-contain transition-transform duration-300 motion-safe:group-hover:scale-[1.025]" src={item.coverUrl} alt="" />
                                    <span className="absolute right-3 bottom-3 rounded bg-background px-2 py-1.5 text-xs opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">套用提示词</span>
                                </span>
                                <span className="mt-2 block truncate text-[13px] text-muted-foreground group-hover:text-foreground">{item.title}</span>
                            </button>
                        ))}
                        {!designs.length && <p className="col-span-full py-8 text-sm text-muted-foreground" role="status">{commerce.isError ? "模板加载失败" : commerce.isPending ? "加载中…" : "暂无模板"}</p>}
                    </div>
                ) : <>
                    <Masonry
                        columns={MASONRY_COLUMNS}
                        gutter={16}
                        fresh
                        items={masonryItems}
                        itemRender={renderPromptCard}
                    />
                    {promptShowcase.length > 0 ? (
                        <div className="mt-6 text-center text-xs text-stone-500 dark:text-stone-400">
                            {promptsQuery.isFetchingNextPage ? "加载中..." : promptsQuery.hasNextPage ? "继续向下滚动加载更多" : "已经到底了"}
                        </div>
                    ) : null}
                    <a href="https://prompts.tdeh.top/" target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">提示词仓库 <ArrowUpRight className="size-4" /></a>
                </>}
            </section>
            <AssetPickerModal
                open={assetPickerOpen}
                defaultTab="my-assets"
                onInsert={(payload) => {
                    addPendingAsset(payload);
                    setAssetPickerOpen(false);
                }}
                onClose={() => setAssetPickerOpen(false)}
            />
            <Image.PreviewGroup
                items={previewItems}
                preview={{
                    open: previewOpen,
                    current: previewIndex,
                    onOpenChange: setPreviewOpen,
                    onChange: setPreviewIndex,
                }}
            />
        </main>
    );
}
