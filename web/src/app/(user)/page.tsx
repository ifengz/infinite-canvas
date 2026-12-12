"use client";

import { ArrowRight, ArrowUpRight, MousePointer2 } from "lucide-react";
import { type ChangeEvent, type UIEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Image, Masonry, Segmented, Tag } from "antd";
import { nanoid } from "nanoid";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { usePromptList } from "@/components/prompts/use-prompt-list";
import { ALL_PROMPTS_OPTION, type Prompt } from "@/services/api/prompts";
import { uploadAssetMediaFile } from "@/services/file-storage";
import { promptThumbnail, retryImageWithProxy, uploadImage } from "@/services/image-storage";
import { useEffectiveConfig } from "@/stores/use-config-store";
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
    const { message } = App.useApp();
    const router = useRouter();
    const ready = useUserStore((state) => state.isReady);
    const signedIn = useUserStore((state) => !!state.user);
    const effectiveConfig = useEffectiveConfig();
    const createProject = useCanvasStore((state) => state.createProject);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const { query: promptsQuery, items: promptShowcase } = usePromptList({ keyword: "", tags: [], category: ALL_PROMPTS_OPTION });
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
    const pendingAssetCountsRef = useRef<Record<InsertAssetPayload["kind"], number>>({ text: 0, image: 0, video: 0, audio: 0 });

    useEffect(() => {
        if (promptsQuery.isError) message.error(promptsQuery.error instanceof Error ? promptsQuery.error.message : "获取提示词失败");
    }, [message, promptsQuery.error, promptsQuery.isError]);

    const loadMorePrompts = (event: UIEvent<HTMLElement>) => {
        const target = event.currentTarget;
        if (promptsQuery.hasNextPage && !promptsQuery.isFetchingNextPage && target.scrollTop + target.clientHeight >= target.scrollHeight - 120) {
            void promptsQuery.fetchNextPage();
        }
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
        <main onScroll={loadMorePrompts} className={`${styles.home} relative h-full overflow-x-hidden overflow-y-auto bg-background text-foreground`}>
            <section className="relative mx-auto min-h-[calc(100vh-4rem)] max-w-7xl px-4 sm:px-6">
                <section className="relative flex min-h-[400px] flex-col items-center justify-center py-10" aria-busy={!ready}>
                    {ready && !signedIn && (
                        <div className="flex flex-col items-center gap-10">
                            <h1 className="text-[44px] leading-tight font-bold sm:text-[72px]">
                                无限<span className={styles.selection}>画布<MousePointer2 aria-hidden className={styles.pointer} /></span>
                            </h1>
                            <Link href="/login" className="group inline-flex items-center gap-3 rounded-lg bg-primary! px-6 py-3 text-base font-medium text-primary-foreground!">
                                登录开始创作 <ArrowRight className="size-5 motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />
                            </Link>
                        </div>
                    )}
                    {ready && signedIn && <div className={`${styles.composer} w-full max-w-[820px]`}>
                        <div className="mb-3 flex justify-center">
                            <Segmented
                                value={submitTarget}
                                onChange={(value) => setSubmitTarget(value as "canvas" | "image")}
                                options={[{ label: "画布 Agent", value: "canvas" }, { label: "直接生图", value: "image" }]}
                            />
                        </div>
                        <CanvasAssistantComposer
                            prompt={prompt}
                            isRunning={false}
                            references={pendingAssets.map((asset) => asset.reference)}
                            selectedSkills={submitTarget === "image" ? [] : selectedSkills}
                            agentConfig={agentConfig}
                            onAgentConfigChange={(patch) => setAgentConfig((current) => ({ ...current, ...patch }))}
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
                    {ready && <div className={styles.stickers} aria-hidden="true">
                        <span className={styles.flower} />
                        <span className={styles.loop} />
                        {!signedIn && <span className={styles.pencil} />}
                        {!signedIn && <span className={styles.star} />}
                    </div>}
                    <input ref={uploadInputRef} hidden type="file" accept="image/*,video/*,audio/*" onChange={onUploadInputChange} />
                </section>

                <section className="relative mx-auto mb-20 max-w-6xl border-t border-border pt-6">
                    <div className="mb-5 flex flex-wrap items-center gap-3">
                        <h2 className="mr-auto text-xl font-semibold sm:text-2xl">灵感画廊</h2>
                        <a href="https://prompts.tdeh.top/" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
                            提示词仓库 <ArrowUpRight className="size-4" />
                        </a>
                        <Button type="link" href="/prompts" icon={<ArrowRight className="size-4" />} iconPlacement="end">
                            提示词库
                        </Button>
                    </div>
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
                </section>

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
