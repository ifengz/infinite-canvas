"use client";

import { useCallback, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { App, Button, Tooltip, Typography } from "antd";
import { ArrowUp, Bot, ChevronRight, Copy, ImageIcon, LoaderCircle, PanelRightClose, Plus, Square } from "lucide-react";
import { nanoid } from "nanoid";

import { CanvasImageSettingsPopover } from "@/app/(user)/canvas/components/canvas-image-settings-popover";
import { CanvasPromptChipInput } from "@/app/(user)/canvas/components/canvas-prompt-chip-input";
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
import { pickAssistantReferenceIds, type AssistantFocusSnapshot } from "../assistant-context";

export type MentionCandidate = { id: string; title: string; dataUrl?: string; storageKey?: string; previewUrl?: string; prompt?: string };

// shortcut: 按名称排除画布专属技能，若命名不含关键词仍会进列表，后续有分类字段再按字段过滤
const workbenchSkillFilter = (skill: AgentSkill) =>
    skill.source === "user" || !/(画布|节点|连线|分镜|storyboard|脚本|导演|视频|运镜|workflow)/i.test(`${skill.name} ${skill.id}`);

type Props = {
    focus: AssistantFocusSnapshot | null;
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
    onClose: () => void;
};

export function ImageAssistantPanel({
    focus,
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
    onClose,
}: Props) {
    const theme = useCreationTheme();
    const { message } = App.useApp();
    const previewRevision = useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision, getImagePreviewRevision);
    const effectiveConfig = useEffectiveConfig();
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const copyText = useCopyText();
    const [input, setInput] = useState("");
    const [preparing, setPreparing] = useState(false);
    const [referenceIds, setReferenceIds] = useState<string[]>([]);
    const [selectedSkills, setSelectedSkills] = useState<CanvasAgentSkillSelection[]>([]);
    const [attachCurrent, setAttachCurrent] = useState(true);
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

    const hasFocusImage = Boolean(focus?.imageId);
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
    const submit = async (text: string, ids: string[]) => {
        if (!text.trim() || running || preparingRef.current) return;
        const picked = pickAssistantReferenceIds(ids, attachCurrent, focus?.imageId);
        const candidates = picked.ids.map((id) => refsByIdRef.current.get(id)).filter((item): item is ReferenceImage => Boolean(item));
        preparingRef.current = true;
        setPreparing(true);
        try {
            const resolved = (await Promise.all(candidates.map(async (item) => {
                if (item.dataUrl?.startsWith("data:")) return item;
                const dataUrl = await imageToDataUrl({ dataUrl: item.dataUrl, storageKey: item.storageKey }).catch(() => "");
                return dataUrl ? { ...item, dataUrl } : null;
            }))).filter((item): item is ReferenceImage => Boolean(item));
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
            setInput("");
            setReferenceIds([]);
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
                    <Bot className="size-4" />
                    创作助手
                </div>
                <div className="flex items-center gap-1">
                    <Tooltip title="新对话">
                        <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<Plus className="size-4" />} disabled={!messages.length || running} aria-label="新对话" onClick={() => { onNewChat(); setInput(""); setReferenceIds([]); setSelectedSkills([]); }} />
                    </Tooltip>
                    <Tooltip title="收起助手">
                        <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<PanelRightClose className="size-4" />} aria-label="收起助手" onClick={onClose} />
                    </Tooltip>
                </div>
            </div>

            <div className="thin-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-sm [overflow-wrap:anywhere] sm:p-4">
                {!messages.length && (
                    <div className="flex flex-col items-start gap-2 text-sm leading-6">
                        <p className="m-0 text-sm opacity-75">输入 @ 选择参考图、/ 选技能或直接描述需求；也可直接粘贴图片。出图前先给你确认。</p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                            {hasFocusImage && <Button size="small" className="!rounded-full" onClick={() => void submit("把当前图的背景换成干净的纯色，保持主体不变", [])}>换个纯色背景</Button>}
                            <Button size="small" className="!rounded-full" onClick={() => void submit("帮我优化左栏的提示词，让它画面感更强", [])}>优化左栏提示词</Button>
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
            </div>

            <div className="shrink-0 px-2 pb-2">
                <div className="rounded-2xl border px-3 pb-3 pt-3" style={{ background: theme.toolbar.panel, borderColor: theme.node.stroke }}>
                    <CanvasPromptChipInput
                        quickInsert
                        value={input}
                        references={chipReferences}
                        skills={selectedSkills}
                        onChange={setInput}
                        onReferenceIdsChange={setReferenceIds}
                        onSubmit={(value, ids) => { void submit(value ?? input, ids ?? referenceIds); }}
                        onPasteImage={handlePasteImage}
                        onSkillSelect={skillSelect}
                        onSkillRemove={skillRemove}
                        skillFilter={workbenchSkillFilter}
                        placeholder="输入 @ 选图、/ 选技能，或直接描述…"
                        className="thin-scrollbar max-h-[220px] min-h-14 w-full px-1 py-0 text-sm leading-5"
                        style={{ color: theme.node.text }}
                    />
                    <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                            <CanvasImageSettingsPopover
                                config={effectiveConfig}
                                placement="topLeft"
                                showCount={false}
                                buttonIcon={<ImageIcon className="size-3.5" />}
                                buttonClassName="!h-8 !min-w-0 !max-w-[132px] !justify-start !rounded-full !px-2.5"
                                onConfigChange={(key, value) => {
                                    if (key === "size") updateConfig("size", value);
                                    else if (key === "quality") updateConfig("quality", value);
                                }}
                            />
                            {hasFocusImage && (
                                <Button
                                    type={attachCurrent ? "text" : "default"}
                                    size="small"
                                    title="@ 了其他图时只使用 @ 的图；未 @ 时按此开关决定是否附带当前图"
                                    className="!h-8 !max-w-[140px] !rounded-full !px-2.5"
                                    style={{ color: theme.node.text, background: attachCurrent ? theme.toolbar.itemHover : undefined }}
                                    onClick={() => setAttachCurrent(!attachCurrent)}
                                >
                                    <span className="truncate text-xs">{attachCurrent ? "带当前图" : "不带当前图"}</span>
                                </Button>
                            )}
                        </div>
                        <Button
                            type="primary"
                            shape="circle"
                            className="!size-10 !min-w-10 shrink-0"
                            disabled={!running && (!input.trim() || preparing)}
                            onClick={() => (running ? onStop() : void submit(input, referenceIds))}
                            aria-label={running ? "停止" : "发送"}
                            icon={running ? <Square className="size-4 fill-current" /> : <ArrowUp className="size-4" />}
                        />
                    </div>
                </div>
            </div>
        </div>
    );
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
                <Button size="small" type="primary" onClick={() => onFillPrompt(card.prompt)}>填入左栏</Button>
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
                    {card.references.slice(0, 4).map((ref) => <img key={ref.id} src={ref.dataUrl} alt={ref.name} title={ref.name} className="size-11 rounded-md border border-border object-cover" />)}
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
