"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { App, Button, Modal, Popconfirm, Segmented, Switch, Tooltip, Typography } from "antd";
import { ArrowUp, Bot, ChevronRight, CirclePlay, Copy, History, ImageIcon, LoaderCircle, PanelLeftClose, Plus, Settings2, Sparkles, Square, Trash2, Zap } from "lucide-react";
import { nanoid } from "nanoid";

import { CanvasImageSettingsPopover } from "@/app/(user)/canvas/components/canvas-image-settings-popover";
import { CanvasPromptChipInput } from "@/app/(user)/canvas/components/canvas-prompt-chip-input";
import { useComposerInputHeight } from "@/app/(user)/canvas/components/canvas-assistant-composer";
import { MAX_CANVAS_AGENT_SKILLS, type CanvasAgentSkillSelection } from "@/app/(user)/canvas/types";
import { imageSizeLabel } from "@/components/image-settings-panel";
import type { AgentSkill } from "@/services/api/agent-skills";
import { useCopyText } from "@/hooks/use-copy-text";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useCreationTheme } from "@/stores/use-theme-store";
import { getImagePreviewRevision, imageToDataUrl, subscribeImagePreviews } from "@/services/image-storage";
import type { ReferenceImage } from "@/types/image";
import type { CanvasResourceReference } from "@/app/(user)/canvas/utils/canvas-resource-references";

import type { AssistantCard, AssistantChoiceQuestion, AssistantMessage, AssistantSendInput } from "../use-image-assistant";
import { pickAssistantReferenceIds, readAssistantSettings, writeAssistantSettings, type AssistantFocusSnapshot } from "../assistant-context";

export type MentionCandidate = { id: string; title: string; dataUrl?: string; storageKey?: string; previewUrl?: string; prompt?: string };

// shortcut: 按名称排除画布专属技能，若命名不含关键词仍会进列表，后续有分类字段再按字段过滤
const workbenchSkillFilter = (skill: AgentSkill) =>
    skill.source === "user" || !/(画布|节点|连线|分镜|storyboard|脚本|导演|视频|运镜|workflow)/i.test(`${skill.name} ${skill.id}`);

const CARD_CHOICE = { label: "选方向", text: "我想做一张海报但方向还没定，先用选项卡给我 3 个风格方向让我挑，先不要生成图片" };
const CARD_PROMPT = { label: "写提示词", text: "帮我写一条白底电商主图的生图提示词，主体是陶瓷马克杯，用建议卡给我" };
const QUICK_CARDS_CURRENT = [
    { label: "换底色", text: "把当前图的背景换成干净的浅米色，保持主体和构图不变，只给确认卡" },
    { label: "同风格扩图", text: "按当前图的风格再出 2 张构图略有变化的图，只给确认卡" },
    CARD_CHOICE,
    CARD_PROMPT,
];
const QUICK_CARDS_PLAIN = [
    { label: "画一张", text: "帮我生成一只放在窗边的极简白瓷杯，柔和晨光，1:1 白底摄影感，只给确认卡" },
    CARD_PROMPT,
    CARD_CHOICE,
    { label: "主图提示", text: "帮我写一条雨后街角咖啡馆的生图提示词，电影感光影，用建议卡给我" },
];

type Props = {
    focus: AssistantFocusSnapshot | null;
    prompt: string;
    onPromptChange: (text: string) => void;
    onDirectGenerate: (refs?: ReferenceImage[]) => void;
    mentionCandidates: MentionCandidate[];
    modelLabel: string;
    messages: AssistantMessage[];
    running: boolean;
    estimateCost: (count: number) => string;
    onSend: (input: AssistantSendInput) => void;
    onStop: () => void;
    onConfirm: (messageId: string, cardId: string) => void;
    onCancel: (messageId: string, cardId: string) => void;
    onSubmitChoice: (messageId: string, cardId: string, answers: string[]) => void;
    onFillPrompt: (text: string) => void;
    onNewChat: () => void;
    sessions: Array<{ id: string; title: string; updatedAt: number }>;
    activeSessionId: string;
    onOpenSession: (id: string) => void;
    onDeleteSession: (id: string) => void;
    onOpenConfig: () => void;
    onClose: () => void;
};

export function ImageAssistantPanel({
    focus,
    prompt,
    onPromptChange,
    onDirectGenerate,
    mentionCandidates,
    modelLabel,
    messages,
    running,
    estimateCost,
    onSend,
    onStop,
    onConfirm,
    onCancel,
    onSubmitChoice,
    onFillPrompt,
    onNewChat,
    sessions,
    activeSessionId,
    onOpenSession,
    onDeleteSession,
    onOpenConfig,
    onClose,
}: Props) {
    const theme = useCreationTheme();
    const { message } = App.useApp();
    const previewRevision = useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision, getImagePreviewRevision);
    const effectiveConfig = useEffectiveConfig();
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const copyText = useCopyText();
    const [preparing, setPreparing] = useState(false);
    const [referenceIds, setReferenceIds] = useState<string[]>([]);
    const [selectedSkills, setSelectedSkills] = useState<CanvasAgentSkillSelection[]>([]);
    const [attachCurrent, setAttachCurrent] = useState(() => readAssistantSettings().attachCurrent);
    const [view, setView] = useState<"chat" | "history">("chat");
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [guideOpen, setGuideOpen] = useState(false);
    const [textApiMode, setTextApiMode] = useState<"chat" | "responses">(() => readAssistantSettings().textApiMode);
    const toggleAttachCurrent = (next: boolean) => {
        setAttachCurrent(next);
        writeAssistantSettings({ attachCurrent: next });
    };
    const [uploaded, setUploaded] = useState<MentionCandidate[]>([]);

    const labelsRef = useRef(new Map<string, string>());
    const labelCounterRef = useRef(1);
    const labelFor = (id: string) => {
        let label = labelsRef.current.get(id);
        if (!label) {
            label = `图片${labelCounterRef.current++}`;
            labelsRef.current.set(id, label);
        }
        return label;
    };

    const { chipReferences, refById, labelById } = useMemo(() => {
        const seen = new Set<string>();
        const all = [...uploaded, ...mentionCandidates].filter((item) => {
            if (!item.id || !(item.previewUrl || item.dataUrl) || seen.has(item.id)) return false;
            seen.add(item.id);
            return true;
        });
        const refsMap = new Map<string, ReferenceImage>();
        const labelsMap = new Map<string, string>();
        const chipReferences: CanvasResourceReference[] = all.map((item) => {
            const label = labelFor(item.id);
            refsMap.set(item.id, { id: item.id, name: item.title, type: "image/png", dataUrl: item.dataUrl || "", storageKey: item.storageKey });
            labelsMap.set(item.id, label);
            return { id: item.id, nodeId: item.id, label, title: item.title, kind: "image" as const, previewUrl: item.previewUrl || item.dataUrl || "", text: item.prompt, active: true };
        });
        return { chipReferences, refById: refsMap, labelById: labelsMap };
    }, [mentionCandidates, uploaded, previewRevision]);
    const refsByIdRef = useRef(refById);
    refsByIdRef.current = refById;
    const labelsByIdRef = useRef(labelById);
    labelsByIdRef.current = labelById;

    const { inputHeight, resizeHandle } = useComposerInputHeight("agent-input-height-image");
    const hasFocusImage = Boolean(focus?.imageId);
    const showCurrentCards = hasFocusImage && attachCurrent;
    const iconButtonStyle = { color: theme.node.text };

    const handlePasteImage = async (file: File) => {
        const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
        });
        const id = `paste_${nanoid()}`;
        setUploaded((current) => [{ id, title: file.name || "粘贴图片", dataUrl }, ...current]);
        return id;
    };

    const preparingRef = useRef(false);
    const resolveRefs = async (ids: string[]) => {
        const picked = pickAssistantReferenceIds(ids, attachCurrent, focus?.imageId);
        const candidates = picked.ids.map((id) => refsByIdRef.current.get(id)).filter((item): item is ReferenceImage => Boolean(item));
        const resolved = (await Promise.all(candidates.map(async (item) => {
            if (item.dataUrl?.startsWith("data:")) return item;
            const dataUrl = await imageToDataUrl({ dataUrl: item.dataUrl, storageKey: item.storageKey }).catch(() => "");
            return dataUrl ? { ...item, dataUrl } : null;
        }))).filter((item): item is ReferenceImage => Boolean(item));
        return { picked, candidates, resolved };
    };

    const submit = async (text: string, ids: string[]) => {
        if (!text.trim() || running || preparingRef.current) return;
        preparingRef.current = true;
        setPreparing(true);
        try {
            const { picked, candidates, resolved } = await resolveRefs(ids);
            if (candidates.length && !resolved.length) {
                message.warning("所选参考图读取失败，本次未发送，请换一张图重试");
                return;
            }
            onSend({
                text,
                references: resolved,
                skills: selectedSkills,
                attachCurrent: picked.usedCurrent && resolved.length > 0,
                mentionedLabels: ids.map((id) => labelsByIdRef.current.get(id) || "").filter(Boolean),
            });
            onPromptChange("");
            setReferenceIds([]);
        } finally {
            preparingRef.current = false;
            setPreparing(false);
        }
    };

    const directGenerate = async () => {
        if (!prompt.trim() || running || preparingRef.current) return;
        preparingRef.current = true;
        setPreparing(true);
        try {
            const { candidates, resolved } = await resolveRefs(referenceIds);
            if (candidates.length && !resolved.length) {
                message.warning("所选参考图读取失败，未提交生成");
                return;
            }
            // 未 @ 图时传 undefined 沿用左栏参考图列表；芯片开着时传解析出的参考图（或直接传 undefined 走左栏）
            onDirectGenerate(referenceIds.length ? resolved : undefined);
        } finally {
            preparingRef.current = false;
            setPreparing(false);
        }
    };


    const skillSelect = useCallback((skill: CanvasAgentSkillSelection) => {
        setSelectedSkills((prev) => prev.length < MAX_CANVAS_AGENT_SKILLS && !prev.some((item) => item.id === skill.id && item.source === skill.source) ? [...prev, skill] : prev);
    }, []);
    const skillRemove = useCallback((id: string, source: CanvasAgentSkillSelection["source"]) => {
        setSelectedSkills((prev) => prev.filter((item) => item.id !== id || item.source !== source));
    }, []);

    return (
        <div className="flex h-full min-h-0 flex-col" style={{ color: theme.node.text }}>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2" style={{ borderColor: theme.node.stroke }}>
                <div className="flex items-center gap-2 text-sm font-medium">
                    {view === "history" ? <History className="size-4" /> : <Bot className="size-4" />}
                    {view === "history" ? "历史记录" : "创作助手"}
                </div>
                <div className="flex items-center gap-1">
                    <Tooltip title={view === "history" ? "返回对话" : "历史会话"}>
                        <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={{ ...iconButtonStyle, background: view === "history" ? theme.toolbar.activeBg : undefined }} icon={<History className="size-4" />} aria-label={view === "history" ? "返回对话" : "历史会话"} onClick={() => setView(view === "history" ? "chat" : "history")} />
                    </Tooltip>
                    <Tooltip title="新对话">
                        <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<Plus className="size-4" />} disabled={running} aria-label="新对话" onClick={() => { onNewChat(); onPromptChange(""); setReferenceIds([]); setSelectedSkills([]); setView("chat"); }} />
                    </Tooltip>
                    <Tooltip title="助手设置">
                        <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<Settings2 className="size-4" />} aria-label="助手设置" onClick={() => setSettingsOpen(true)} />
                    </Tooltip>
                    <Tooltip title="功能演示">
                        <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<CirclePlay className="size-4" />} aria-label="功能演示" onClick={() => setGuideOpen(true)} />
                    </Tooltip>
                    <Tooltip title="翻回参数表单">
                        <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<PanelLeftClose className="size-4" />} aria-label="翻回参数表单" onClick={onClose} />
                    </Tooltip>
                </div>
            </div>

            <div className="thin-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-sm [overflow-wrap:anywhere] sm:p-4">
                {view === "history" ? (
                    <div className="flex flex-col gap-1.5">
                        {!sessions.length && <p className="text-xs opacity-60">暂无历史会话，聊过几轮后会自动保存在这里（最多保留 30 个）。</p>}
                        {sessions.map((session) => (
                            <div key={session.id} className="flex items-center gap-1 rounded-xl px-2 py-1.5 hover:bg-muted" style={session.id === activeSessionId ? { background: theme.toolbar.activeBg } : undefined}>
                                <button type="button" className="min-w-0 flex-1 cursor-pointer bg-transparent py-0.5 text-left" onClick={() => { onOpenSession(session.id); setView("chat"); }}>
                                    <div className="truncate text-sm font-medium" style={{ color: theme.node.text }}>{session.title}</div>
                                    <div className="text-xs opacity-55">{new Date(session.updatedAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</div>
                                </button>
                                <Popconfirm title="删除这条对话记录？" okText="删除" cancelText="取消" onConfirm={() => onDeleteSession(session.id)}>
                                    <Button type="text" shape="circle" size="small" aria-label="删除会话" icon={<Trash2 className="size-3.5" />} />
                                </Popconfirm>
                            </div>
                        ))}
                    </div>
                ) : <>
                {!messages.length && (
                    <div className="flex min-h-full flex-col items-center justify-center px-4 text-center">
                        <div className="grid size-12 place-items-center rounded-2xl" style={{ background: theme.node.fill }}>
                            <Sparkles className="size-5" />
                        </div>
                        <div className="mt-4 text-base font-medium">{showCurrentCards ? "想怎么改当前这张图？" : "从一个想法开始"}</div>
                        <div className="mt-2 flex flex-col items-center text-[13px] leading-6" style={{ color: theme.node.muted }}>
                            <div>{showCurrentCards ? "当前看图区的图我能看到，也可以 @ 其他图" : hasFocusImage ? "当前图未附带（可点底部开关开启），或 @ 选图" : "想画什么图、写什么提示词，直接告诉我就行"}</div>
                            <div>输入 @ 引用图片，输入 / 调用技能，可直接粘贴图片</div>
                        </div>
                        <Button type="link" size="small" className="mt-1" icon={<CirclePlay className="size-3.5" />} onClick={() => setGuideOpen(true)}>看功能演示</Button>
                        <div className="mt-3 grid w-full grid-cols-2 gap-2">
                            {(showCurrentCards ? QUICK_CARDS_CURRENT : QUICK_CARDS_PLAIN).map((item) => (
                                <Button
                                    key={item.label}
                                    size="small"
                                    shape="round"
                                    className="!w-full !text-xs"
                                    onClick={(event) => {
                                        const root = event.currentTarget.closest("aside");
                                        onPromptChange(item.text);
                                        requestAnimationFrame(() => {
                                            (root?.querySelector('div[contenteditable="true"]') as HTMLElement | null)?.focus();
                                        });
                                    }}
                                >
                                    {item.label}
                                </Button>
                            ))}
                        </div>
                        <div className="mt-4 w-full rounded-xl border border-dashed px-3 py-2 text-xs leading-5" style={{ borderColor: theme.node.stroke, background: theme.node.panel, color: theme.node.muted }}>
                            出图前先给你确认卡；想跳过对话可点输入框右下的「直接生成」按钮
                        </div>
                    </div>
                )}
                {messages.map((item) => {
                    const runningEmpty = item.streaming && !item.text;
                    return (
                        <div key={item.id} className={`flex flex-col gap-2 ${item.role === "user" ? "items-end" : "items-start"}`}>
                            {runningEmpty && (
                                <div role="status" className="flex w-full items-center gap-1.5 text-sm opacity-75">
                                    <span className="inline-flex motion-safe:animate-spin" aria-hidden="true"><LoaderCircle className="size-3.5" /></span>
                                    思考中…
                                </div>
                            )}
                            {item.text ? (
                                <div
                                    className={`whitespace-pre-wrap rounded-2xl py-2 text-sm leading-6 ${item.role === "user" ? "max-w-[88%] px-3" : "w-full px-0"}`}
                                    style={item.role === "user" ? { background: theme.toolbar.activeBg, color: theme.toolbar.activeText } : { color: theme.node.text }}
                                >
                                    {item.text}
                                    {item.streaming && <span className="ml-1 inline-flex motion-safe:animate-spin align-middle" aria-hidden="true"><LoaderCircle className="size-3.5" /></span>}
                                </div>
                            ) : null}
                            {item.error && <Typography.Text type="danger" className="!text-xs">{item.error}</Typography.Text>}
                            {!item.streaming && item.text && (
                                <div className={`flex items-center gap-1 ${item.role === "assistant" ? "-mt-3" : ""}`}>
                                    <Button shape="circle" size="small" style={{ borderColor: theme.node.stroke }} icon={<Copy className="size-3.5" />} onClick={() => copyText(item.text, "消息已复制")} title="复制" />
                                </div>
                            )}
                            {item.cards.map((card) => (
                                <CardView
                                    key={card.id}
                                    card={card}
                                    modelLabel={modelLabel}
                                    estimateCost={estimateCost}
                                    onConfirm={() => onConfirm(item.id, card.id)}
                                    onCancel={() => onCancel(item.id, card.id)}
                                    onSubmitChoice={(answers) => onSubmitChoice(item.id, card.id, answers)}
                                    onFillPrompt={onFillPrompt}
                                />
                            ))}
                        </div>
                    );
                })}
                </>}
            </div>

            <div className="shrink-0 px-2 pb-2">
                <div className="relative rounded-2xl border px-3 pb-3 pt-3" style={{ background: theme.toolbar.panel, borderColor: theme.node.stroke }}>
                    {resizeHandle}
                    <CanvasPromptChipInput
                        quickInsert
                        value={prompt}
                        references={chipReferences}
                        skills={selectedSkills}
                        onChange={onPromptChange}
                        onReferenceIdsChange={setReferenceIds}
                        onSubmit={(value, ids) => { void submit(value ?? prompt, ids ?? referenceIds); }}
                        onPasteImage={handlePasteImage}
                        onSkillSelect={skillSelect}
                        onSkillRemove={skillRemove}
                        skillFilter={workbenchSkillFilter}
                        placeholder="输入 @ 选图、/ 选技能，或直接描述…"
                        className="thin-scrollbar max-h-[220px] min-h-14 w-full px-1 py-0 text-sm leading-5"
                        style={{ color: theme.node.text, ...(inputHeight ? { height: inputHeight, minHeight: inputHeight, maxHeight: inputHeight } : undefined) }}
                    />
                    <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                            <CanvasImageSettingsPopover
                                config={effectiveConfig}
                                placement="topLeft"
                                showCount
                                buttonIcon={<ImageIcon className="size-3.5" />}
                                buttonClassName="!h-8 !min-w-0 !max-w-[132px] !justify-start !rounded-full !px-2.5"
                                onConfigChange={(key, value) => {
                                    if (key === "size" || key === "quality" || key === "count") updateConfig(key, value);
                                }}
                            />
                            <Button
                                type={attachCurrent ? "text" : "default"}
                                size="small"
                                title="@ 了其他图时只使用 @ 的图；未 @ 时按此开关决定是否附带当前图（看图区无图时自动忽略）"
                                className="!h-8 !max-w-[140px] !rounded-full !px-2.5"
                                style={{ color: theme.node.text, background: attachCurrent ? theme.toolbar.itemHover : undefined }}
                                onClick={() => toggleAttachCurrent(!attachCurrent)}
                            >
                                <span className="truncate text-xs">{attachCurrent ? "带当前图" : "不带当前图"}</span>
                            </Button>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                            <Tooltip title="直接生成（不经过 AI 对话，走提示词优化确认）">
                                <Button type="text" className="!h-8 !w-8 !min-w-8 !rounded-full" style={iconButtonStyle} disabled={!prompt.trim() || running || preparing} aria-label="直接生成" icon={<Zap className="size-4" />} onClick={() => void directGenerate()} />
                            </Tooltip>
                            <Button
                                type="primary"
                                shape="circle"
                                className="!size-10 !min-w-10 shrink-0"
                                disabled={!running && (!prompt.trim() || preparing)}
                                onClick={() => (running ? onStop() : void submit(prompt, referenceIds))}
                            aria-label={running ? "停止" : "发送"}
                                    icon={running ? <Square className="size-4 fill-current" /> : <ArrowUp className="size-4" />}
                            />
                        </div>
                    </div>
                </div>
            </div>

            <Modal title="创作助手设置" open={settingsOpen} centered width={480} onCancel={() => setSettingsOpen(false)} footer={<Button type="primary" onClick={() => setSettingsOpen(false)}>完成</Button>}>
                <div className="space-y-3 py-1 text-sm">
                    <div className="flex items-center justify-between gap-4 py-1">
                        <div>
                            <div className="font-medium">文本模型</div>
                            <div className="mt-1 text-xs text-muted-foreground">当前：{effectiveConfig.textModel || effectiveConfig.model || "未设置"}，用于理解需求与工具调用</div>
                        </div>
                        <Button size="small" type="link" onClick={() => { setSettingsOpen(false); onOpenConfig(); }}>去配置</Button>
                    </div>
                    <div className="flex items-center justify-between gap-4 py-1">
                        <div>
                            <div className="font-medium">文本接口</div>
                            <div className="mt-1 text-xs text-muted-foreground">中转渠道多用 Chat；官方接口可用 Responses</div>
                        </div>
                        <Segmented value={textApiMode} options={[{ label: "Chat", value: "chat" }, { label: "Responses", value: "responses" }]} onChange={(value) => { const v = value as "chat" | "responses"; setTextApiMode(v); writeAssistantSettings({ textApiMode: v }); }} />
                    </div>
                    <div className="flex items-center justify-between gap-4 py-1">
                        <div>
                            <div className="font-medium">思考推理</div>
                            <div className="mt-1 text-xs text-muted-foreground">开启后在请求里带上推理参数（需模型与渠道支持）</div>
                        </div>
                        <Switch checked={effectiveConfig.textReasoningEnabled === true} onChange={(checked) => updateConfig("textReasoningEnabled", checked)} />
                    </div>
                    <div className="flex items-center justify-between gap-4 py-1">
                        <div>
                            <div className="font-medium">默认附带当前看图区的图</div>
                            <div className="mt-1 text-xs text-muted-foreground">未 @ 其他图片时，发送消息自动参考当前图（与底部开关同步）</div>
                        </div>
                        <Switch checked={attachCurrent} onChange={toggleAttachCurrent} />
                    </div>
                </div>
            </Modal>

            <Modal title="创作助手 · 使用演示" open={guideOpen} centered width={620} onCancel={() => setGuideOpen(false)} footer={<Button type="primary" onClick={() => { setView("chat"); setGuideOpen(false); onPromptChange("我想给当前产品图换个营销海报风格，先用选项卡给我 3 个不同方向让我挑一挑，先不要生成图片"); }}>填入示例到输入框</Button>}>
                <div className="space-y-3 py-1 text-sm">
                    {[
                        { n: "1", title: "先给它看图（@ 或粘贴）", desc: "输入 @ 搜索历史图、我的素材或当前图，也可以直接 Ctrl+V 粘贴图片进输入框。未 @ 其他图时默认参考当前看图区的图（可开关）。" },
                        { n: "2", title: "给它方法（/ 选技能）", desc: "输入 / 选择图片技能，AI 会按该技能里的提示词与流程规范来组织和交付提示词。" },
                        { n: "3", title: "用对话和选项卡定方向", desc: "描述想法或直接提问；方向多的时候让它出选项卡，点选后它会接着往下走。想要提示词文案可以让它出建议卡填入输入框。" },
                        { n: "4", title: "确认后才扣费出图", desc: "生成前会给出确认卡：参考图缩略图、张数、尺寸、模型渠道和预估价格都列清楚，点「确认生成」才出图。熟手写提示词也可点输入框旁的闪电按钮直接走原提示词优化流程。" },
                    ].map((step) => (
                        <div key={step.n} className="flex gap-3 rounded-xl border border-border p-3">
                            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-medium">{step.n}</span>
                            <div>
                                <div className="font-medium">{step.title}</div>
                                <div className="mt-1 text-xs leading-5 text-muted-foreground">{step.desc}</div>
                            </div>
                        </div>
                    ))}
                </div>
            </Modal>
        </div>
    );
}

function RefThumb({ item }: { item: ReferenceImage }) {
    const [src, setSrc] = useState(item.dataUrl || "");
    useEffect(() => {
        let active = true;
        setSrc(item.dataUrl || "");
        if (!item.dataUrl && item.storageKey) {
            void imageToDataUrl({ storageKey: item.storageKey }).then((url) => { if (active) setSrc(url); }).catch(() => {});
        }
        return () => { active = false; };
    }, [item.dataUrl, item.storageKey]);
    return src ? <img src={src} alt={item.name} title={item.name} className="size-11 rounded-md border border-border object-cover" /> : null;
}

function CardView({
    card,
    modelLabel,
    estimateCost,
    onConfirm,
    onCancel,
    onSubmitChoice,
    onFillPrompt,
}: {
    card: AssistantCard;
    modelLabel: string;
    estimateCost: (count: number) => string;
    onConfirm: () => void;
    onCancel: () => void;
    onSubmitChoice: (answers: string[]) => void;
    onFillPrompt: (text: string) => void;
}) {
    if (card.kind === "choice") {
        return <ChoiceCardView cardId={card.id} questions={card.questions} answers={card.answers} onSubmit={onSubmitChoice} />;
    }
    if (card.kind === "suggestion") {
        return (
            <div className="w-full rounded-xl border border-border p-2.5 text-xs">
                <div className="font-medium">提示词建议</div>
                <p className="my-1.5 whitespace-pre-wrap break-words text-xs leading-5 text-muted-foreground">{card.prompt}</p>
                <Button size="small" type="primary" onClick={() => onFillPrompt(card.prompt)}>填入输入框</Button>
            </div>
        );
    }
    const sizeLabel = imageSizeLabel(card.size || "auto");
    const cost = estimateCost(card.count);
    return (
        <div className="w-full rounded-xl border border-border p-2.5 text-xs">
            <div className="font-medium">{card.references.length ? `基于 ${card.references.length} 张参考图改图` : "文生图"} · {card.count} 张 · {sizeLabel}</div>
            <div className="mt-0.5 text-muted-foreground">模型：{modelLabel}</div>
            {card.references.length > 0 && (
                <div className="mt-1.5 flex gap-1.5">
                    {card.references.slice(0, 4).map((ref) => <RefThumb key={ref.id} item={ref} />)}
                </div>
            )}
            <p className="my-1.5 line-clamp-3 break-words text-xs leading-5 text-muted-foreground" title={card.prompt}>{card.prompt}</p>
            {card.state === "pending" && <>
                {cost && <div className="mb-1.5 text-muted-foreground">预估：{cost}</div>}
                <div className="flex gap-1.5">
                    <Button size="small" type="primary" onClick={onConfirm}>确认生成</Button>
                    <Button size="small" onClick={onCancel}>取消</Button>
                </div>
            </>}
            {card.state === "submitted" && <span className="text-muted-foreground">已提交，新批次已进入历史记录</span>}
            {card.state === "cancelled" && <span className="text-muted-foreground">已取消</span>}
        </div>
    );
}

function ChoiceCardView({ cardId, questions, answers, onSubmit }: {
    cardId: string;
    questions: AssistantChoiceQuestion[];
    answers?: string[];
    onSubmit: (answers: string[]) => void;
}) {
    const theme = useCreationTheme();
    const [questionIndex, setQuestionIndex] = useState(0);
    const [draft, setDraft] = useState<Record<number, number | string>>({});
    if (!questions.length) return null;

    if (answers) {
        return (
            <div className="w-full rounded-2xl border px-3 py-2 text-xs" style={{ borderColor: theme.node.stroke, background: theme.toolbar.panel }}>
                {questions.map((item, index) => (
                    <div key={index} className="leading-5">
                        <span className="opacity-60">{item.question}：</span>
                        <span className="font-medium">{answers[index] || "未作答"}</span>
                    </div>
                ))}
            </div>
        );
    }

    const answer = draft[questionIndex];
    const updateAnswer = (value: number | string) => setDraft((prev) => ({ ...prev, [questionIndex]: value }));
    const current = questions[questionIndex] || questions[0];
    const responses = questions.map((item, index) => {
        const selected = draft[index];
        return typeof selected === "number" ? item.options[selected] : typeof selected === "string" ? selected.trim() : "";
    });
    const allAnswered = responses.every(Boolean);

    return (
        <form
            data-choice-card={cardId}
            className="grid w-full gap-1 rounded-2xl border p-2.5 text-sm"
            style={{
                background: theme.toolbar.panel,
                borderColor: theme.node.stroke,
                color: theme.node.text,
                "--choice-hover": theme.toolbar.itemHover,
                "--choice-active": theme.toolbar.activeBg,
                "--choice-number-bg": theme.node.text,
                "--choice-number-text": theme.node.panel,
            } as CSSProperties}
            onSubmit={(event) => {
                event.preventDefault();
                if (allAnswered) onSubmit(responses);
            }}
        >
            <div className="mb-1 flex items-start justify-between gap-2 px-2">
                <span className="min-w-0 break-words font-medium">{current.question}</span>
                {questions.length > 1 ? (
                    <div className="flex shrink-0 items-center gap-1 text-xs">
                        <button type="button" aria-label="上一题" disabled={questionIndex === 0} className="cursor-pointer disabled:cursor-default disabled:opacity-30" onClick={() => setQuestionIndex(questionIndex - 1)}><ChevronRight className="size-4 rotate-180" /></button>
                        <span aria-live="polite">{questionIndex + 1}/{questions.length}</span>
                        <button type="button" aria-label="下一题" disabled={questionIndex === questions.length - 1} className="cursor-pointer disabled:cursor-default disabled:opacity-30" onClick={() => setQuestionIndex(questionIndex + 1)}><ChevronRight className="size-4" /></button>
                    </div>
                ) : null}
            </div>
            {current.hint ? <div className="px-2 pb-1 text-xs leading-5 opacity-60">{current.hint}</div> : null}
            {current.options.map((option, index) => (
                <label key={index} className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 leading-5 hover:not-has-checked:bg-[var(--choice-hover)] has-checked:bg-[var(--choice-active)] has-checked:inset-ring-1 has-checked:inset-ring-[var(--choice-number-bg)] has-focus-visible:outline">
                    <input type="radio" name={`choice-${cardId}-${questionIndex}`} className="peer sr-only" checked={answer === index} onChange={() => updateAnswer(index)} />
                    <span aria-hidden="true" className="mt-0.5 grid h-4 min-w-4 shrink-0 place-items-center rounded-sm bg-[var(--choice-active)] px-0.5 text-[11px] leading-none peer-checked:bg-[var(--choice-number-bg)] peer-checked:text-[color:var(--choice-number-text)]">{index + 1}</span>
                    <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{option}</span>
                </label>
            ))}
            <input value={typeof answer === "string" ? answer : ""} onChange={(event) => updateAnswer(event.target.value)} placeholder="输入自己的答案" aria-label="输入自己的答案" className="mx-2 mt-1 rounded-lg border bg-transparent px-2 py-1 text-xs outline-none placeholder:opacity-50" style={{ borderColor: theme.node.stroke, color: theme.node.text }} />
            <button type="submit" disabled={!allAnswered} className="mt-2! h-[26px] w-11 justify-self-end cursor-pointer rounded-lg text-xs! font-medium disabled:cursor-default disabled:opacity-40" style={{ background: theme.node.text, color: theme.node.panel }}>发送</button>
        </form>
    );
}
