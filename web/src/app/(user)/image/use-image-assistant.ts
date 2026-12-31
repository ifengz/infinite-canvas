import { App } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { nanoid } from "nanoid";
import localforage from "localforage";

import { CANVAS_AGENT_JSON_FALLBACK_SIGNAL, requestCanvasAgentTurn } from "@/services/api/canvas-agent";
import { nextCanvasAgentToolFallbackMode, type CanvasAgentProtocolMessage, type CanvasAgentSkillSelection, type CanvasAgentToolMode } from "@/app/(user)/canvas/types";
import type { CanvasAgentToolDefinition } from "@/app/(user)/canvas/agent/canvas-agent-tools";
import { fetchSystemAgentSkillFile, fetchUserAgentSkillFile } from "@/services/api/agent-skills";
import type { AiConfig } from "@/stores/use-config-store";
import { useAgentSkillStore } from "@/stores/use-agent-skill-store";
import { useUserStore } from "@/stores/use-user-store";
import { imageToDataUrl } from "@/services/image-storage";
import type { ReferenceImage } from "@/types/image";
import { buildAssistantContext, parseWorkbenchReply, readAssistantSettings, type AssistantFocusSnapshot } from "./assistant-context";

export type AssistantChoiceQuestion = { question: string; hint?: string; options: string[] };

export type AssistantCard =
    | { kind: "choice"; id: string; questions: AssistantChoiceQuestion[]; answers?: string[] }
    | { kind: "suggestion"; id: string; prompt: string }
    | { kind: "confirm"; id: string; prompt: string; count: number; size?: string; references: ReferenceImage[]; state: "pending" | "submitted" | "cancelled" };

export type AssistantMessage = {
    id: string;
    role: "user" | "assistant";
    text: string;
    cards: AssistantCard[];
    streaming?: boolean;
    error?: string;
};

export type AssistantSendInput = {
    text: string;
    references: ReferenceImage[];
    skills: CanvasAgentSkillSelection[];
    attachCurrent: boolean;
    mentionedLabels: string[];
};

type PersistedSession = {
    id: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    messages: AssistantMessage[];
    protocol: CanvasAgentProtocolMessage[];
    lastTurn: Omit<AssistantSendInput, "text">;
};

const sessionStore = localforage.createInstance({ name: "infinite-canvas", storeName: "image_assistant_sessions" });

const stripRefData = (r: ReferenceImage) => ({ ...r, dataUrl: r.storageKey && r.dataUrl && r.dataUrl.length > 3000 ? "" : r.dataUrl });

function stripForStorage(messages: AssistantMessage[]): AssistantMessage[] {
    return messages
        .filter((msg) => msg.role === "user" || msg.text.trim() || msg.cards.length)
        .map((msg) => ({
            ...msg,
            streaming: false,
            cards: msg.cards.map((card) => card.kind === "confirm" ? { ...card, references: card.references.map(stripRefData) } : card),
        }));
}

async function resolveRefData(refs: ReferenceImage[]): Promise<ReferenceImage[]> {
    return Promise.all(refs.map(async (r) => r.dataUrl ? r : { ...r, dataUrl: await imageToDataUrl({ dataUrl: r.dataUrl, storageKey: r.storageKey }).catch(() => "") }));
}

const ASPECT_SIZES = ["auto", "1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16", "21:9"];

const SYSTEM_PROMPT = `你是生图工作台的创作助手，帮用户写提示词、生成图片和基于参考图改图。
规则：
1. 回复简短（1~3 句话），绝不声称图片已经生成——所有生成和改图都必须用户在确认卡里点确认后才会提交。
2. 你只能看到用户显式提供的图：输入框用 @ 选择的图片、本条消息附带的当前看图区图片（上下文 JSON 里“本次是否默认附带”为 true 时）。其他历史图你看不到，不要假装看过。
3. 工具用法：
- 用户想写或优化提示词：调用 suggest_prompt，prompt 给出可直接生图的完整提示词。
- 用户明确要求生成、改图、换背景、再来几张：调用 generate_image。本轮附带的参考图会自动作为生成参考图；prompt 必须写成独立完整的最终生图提示词（结合参考图主体描述），不要保留 @图片N 标签，也不要只写“背景换米色”这种缺主体的短语。若改图，必须写明保持主体外观、构图和未提及部分不变。用户没指定张数时 count=1；用户明确要求比例时填 size。
- 用户激活了 Skill 且正文要求读取附属文件时：用 read_skill_file（skillId 只能是当前激活 Skill）。
- 方向不明确、缺关键偏好或用户让你给方案挑选时：调用 present_choices 出单选题让用户选。调用后本轮停止，不调用其他工具。
4. 若用户激活了 Skill：遵循其提示词与流程规范，但忽略其中要求操作画布节点、连线的部分，只在工作台交付提示词或确认卡。纯聊天直接回答。你不操作画布节点。`;

const TOOLS = [
    {
        type: "function",
        function: {
            name: "present_choices",
            description: "展示单选题选项卡让用户点选方向或补充关键信息；调用后等待用户回答，本轮不要执行其他操作。",
            parameters: {
                type: "object",
                properties: {
                    questions: {
                        type: "array",
                        minItems: 1,
                        maxItems: 4,
                        items: {
                            type: "object",
                            properties: {
                                question: { type: "string" },
                                hint: { type: "string" },
                                options: { type: "array", minItems: 2, maxItems: 8, items: { type: "string" } },
                            },
                            required: ["question", "options"],
                            additionalProperties: false,
                        },
                    },
                },
                required: ["questions"],
                additionalProperties: false,
            },
        },
    },
    {
        type: "function",
        function: {
            name: "suggest_prompt",
            description: "给出一条可直接用于生图的提示词建议卡，用户可一键填入左栏。",
            parameters: {
                type: "object",
                properties: { prompt: { type: "string" } },
                required: ["prompt"],
                additionalProperties: false,
            },
        },
    },
    {
        type: "function",
        function: {
            name: "generate_image",
            description: "提交一张生成/改图确认卡，用户确认后才真正调用生图模型；本轮附带的参考图自动作为参考图。",
            parameters: {
                type: "object",
                properties: {
                    prompt: { type: "string", description: "完整的最终生图提示词" },
                    count: { type: "integer", minimum: 1, maximum: 4 },
                    size: { type: "string", enum: ASPECT_SIZES },
                },
                required: ["prompt"],
                additionalProperties: false,
            },
        },
    },
    {
        type: "function",
        function: {
            name: "read_skill_file",
            description: "读取当前已激活 Skill 的附属文件（仅限激活 Skill 的文件路径）。",
            parameters: {
                type: "object",
                properties: { skillId: { type: "string" }, path: { type: "string" } },
                required: ["skillId", "path"],
                additionalProperties: false,
            },
        },
    },
] as unknown as CanvasAgentToolDefinition[];

function trimProtocol(messages: CanvasAgentProtocolMessage[]) {
    const recent = messages.slice(-20);
    const firstUser = recent.findIndex((item) => item.role === "user");
    return firstUser > 0 ? recent.slice(firstUser) : recent;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function errorText(error: unknown) {
    return error instanceof Error && error.message ? error.message : "助手请求失败，请稍后重试";
}

async function loadSkillContents(skills: CanvasAgentSkillSelection[]) {
    if (!skills.length) return [];
    const store = useAgentSkillStore.getState();
    if (!store.systemSkills.length && !store.userSkills.length) await store.loadSkills();
    const all = [...useAgentSkillStore.getState().systemSkills, ...useAgentSkillStore.getState().userSkills];
    return skills.map((sel) => all.find((s) => s.id === sel.id && s.source === sel.source && s.enabled)).filter((s): s is NonNullable<typeof s> => Boolean(s));
}

export function useImageAssistant(options: {
    config: AiConfig;
    model: string;
    modelLabel: string;
    size: string;
    quality: string;
    count: number;
    focus: AssistantFocusSnapshot | null;
    composerPrompt: string;
    onGenerate: (params: { prompt: string; count: number; size?: string; references: ReferenceImage[] }) => boolean;
}) {
    const { message } = App.useApp();
    const [messages, setMessages] = useState<AssistantMessage[]>([]);
    const [running, setRunning] = useState(false);
    const [sessions, setSessions] = useState<PersistedSession[]>([]);
    const activeSessionIdRef = useRef(nanoid());
    const [activeSessionId, setActiveSessionId] = useState(activeSessionIdRef.current);
    const sessionsRef = useRef<PersistedSession[]>([]);
    const hydratedRef = useRef(false);
    const latestRef = useRef(options);
    latestRef.current = options;
    const protocolRef = useRef<CanvasAgentProtocolMessage[]>([]);
    const toolModeRef = useRef<CanvasAgentToolMode>("native");
    const abortRef = useRef<AbortController | null>(null);
    const confirmedCardsRef = useRef(new Set<string>());
    const submittedChoiceRef = useRef(new Set<string>());
    const lastTurnRef = useRef<Omit<AssistantSendInput, "text">>({ references: [], skills: [], attachCurrent: true, mentionedLabels: [] });
    const activeSkillSourcesRef = useRef(new Map<string, "system" | "user">());

    const lastMessagesRef = useRef(messages);
    lastMessagesRef.current = messages;

    const persistNow = useCallback(() => {
        if (!hydratedRef.current) return;
        const msgs = lastMessagesRef.current;
        const id = activeSessionIdRef.current;
        const existing = sessionsRef.current.find((s) => s.id === id);
        const rest = sessionsRef.current.filter((s) => s.id !== id);
        const next = !msgs.length && !existing ? rest : [{
            id,
            title: (msgs.find((m) => m.role === "user")?.text || existing?.title || "新对话").slice(0, 40),
            createdAt: existing?.createdAt || Date.now(),
            updatedAt: Date.now(),
            messages: stripForStorage(msgs),
            protocol: protocolRef.current.slice(-20),
            lastTurn: { ...lastTurnRef.current, references: lastTurnRef.current.references.slice(0, 4).map(stripRefData) },
        }, ...rest].slice(0, 30);
        sessionsRef.current = next;
        setSessions(next);
        void sessionStore.setItem("list", next).catch(() => {});
    }, []);

    useEffect(() => {
        let canceled = false;
        void sessionStore.getItem<PersistedSession[]>("list").then((list) => {
            if (canceled) return;
            const saved = Array.isArray(list) ? list : [];
            sessionsRef.current = saved;
            setSessions(saved);
            hydratedRef.current = true;
            if (saved[0] && !lastMessagesRef.current.length) {
                activeSessionIdRef.current = saved[0].id;
                setActiveSessionId(saved[0].id);
                protocolRef.current = saved[0].protocol || [];
                if (saved[0].lastTurn) lastTurnRef.current = saved[0].lastTurn;
                lastMessagesRef.current = saved[0].messages.map((m) => ({ ...m, streaming: false }));
                setMessages(lastMessagesRef.current);
            }
        }).catch(() => { hydratedRef.current = true; });
        return () => { canceled = true; };
    }, []);

    useEffect(() => {
        if (!hydratedRef.current) return;
        const timer = window.setTimeout(persistNow, 400);
        return () => window.clearTimeout(timer);
    }, [messages, running, persistNow]);

    useEffect(() => {
        const onLeave = () => persistNow();
        window.addEventListener("beforeunload", onLeave);
        return () => {
            window.removeEventListener("beforeunload", onLeave);
            abortRef.current?.abort();
        };
    }, [persistNow]);

    const patchMessage = useCallback((id: string, updater: (item: AssistantMessage) => AssistantMessage) => {
        setMessages((current) => current.map((item) => (item.id === id ? updater(item) : item)));
    }, []);

    const send = useCallback(async (input: AssistantSendInput, isFollowUp = false) => {
        const text = input.text.trim();
        if (!text || abortRef.current) return;
        const controller = new AbortController();
        abortRef.current = controller;
        setRunning(true);

        if (!isFollowUp) lastTurnRef.current = { references: input.references, skills: input.skills, attachCurrent: input.attachCurrent, mentionedLabels: input.mentionedLabels };
        const assistantId = nanoid();
        setMessages((list) => [...list, { id: nanoid(), role: "user", text, cards: [] }, { id: assistantId, role: "assistant", text: "", cards: [], streaming: true }]);
        protocolRef.current.push({ role: "user", content: text });

        let skillPrompt = "";
        const buildSystemPrompt = () => `${SYSTEM_PROMPT}${skillPrompt}\n\n【当前工作台上下文 JSON】\n${buildAssistantContext({
            focus: latestRef.current.focus,
            attachCurrentImage: input.attachCurrent,
            mentionedLabels: input.mentionedLabels,
            composerPrompt: latestRef.current.composerPrompt,
            size: latestRef.current.size,
            quality: latestRef.current.quality,
            model: latestRef.current.model,
            modelLabel: latestRef.current.modelLabel,
            count: latestRef.current.count,
        })}`;

        const requestOnce = async (withImages: boolean, textPrefix = "") => {
            const refs = withImages ? input.references.filter((r) => Boolean(r.dataUrl)).slice(0, 4) : [];
            const outgoing = protocolRef.current.map((item, index): CanvasAgentProtocolMessage => {
                if (refs.length && index === protocolRef.current.length - 1 && item.role === "user" && typeof item.content === "string") {
                    return {
                        role: "user",
                        content: [
                            { type: "text", text: `${item.content}\n（本条附带 ${refs.length} 张参考图，将自动用于改图）` },
                            ...refs.map((r) => ({ type: "image_url" as const, image_url: { url: r.dataUrl } })),
                        ],
                    };
                }
                return item;
            });
            const turn = await requestCanvasAgentTurn({
                config: { ...latestRef.current.config, apiMode: readAssistantSettings().textApiMode },
                systemPrompt: buildSystemPrompt(),
                messages: outgoing,
                tools: TOOLS,
                toolMode: toolModeRef.current,
                signal: controller.signal,
                onText: (reply) => patchMessage(assistantId, (item) => ({ ...item, text: textPrefix + reply })),
            });
            toolModeRef.current = turn.toolMode;
            return turn;
        };

        try {
            try {
                const loadedSkills = await loadSkillContents(input.skills);
                activeSkillSourcesRef.current = new Map(loadedSkills.map((s) => [s.id, s.source]));
                if (loadedSkills.length) {
                    skillPrompt = `\n\n【用户激活的 Skill 规范】\n必须按其规范执行提问、方案和提示词格式；忽略其中要求操作画布节点/连线的部分。如需附属文件用 read_skill_file。\n` +
                        loadedSkills.map((s) => `<skill id="${s.id}" name="${s.name}">\n${s.content}\n</skill>`).join("\n");
                }
            } catch {
                skillPrompt = "";
            }
            if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");

            let prefix = "";
            let turn = await requestOnce(Boolean(input.references.length)).catch(async (error) => {
                if ((error as { code?: string })?.code === "image_rejected") return requestOnce(false);
                throw error;
            });

            for (let round = 0; round < 4; round++) {
                if (!turn.toolError && !turn.toolCalls.length && toolModeRef.current === "native" && turn.content.trim() === CANVAS_AGENT_JSON_FALLBACK_SIGNAL) {
                    const nextMode = nextCanvasAgentToolFallbackMode("native");
                    if (!nextMode) break;
                    toolModeRef.current = nextMode;
                    turn = await requestOnce(false, "");
                    round -= 1;
                    continue;
                }

                const extracted = turn.toolCalls.length
                    ? { reply: turn.content || "", calls: turn.toolCalls.map((call) => ({ id: call.id, name: call.name, arguments: call.arguments || {} })) }
                    : parseWorkbenchReply(turn.content);

                if (!extracted.calls.length || turn.toolError) {
                    const finalText = (extracted.reply.trim() || turn.content.trim()) || "这次没有返回内容，换个说法再试试。";
                    protocolRef.current.push({ role: "assistant", content: finalText });
                    patchMessage(assistantId, (item) => ({ ...item, text: finalText }));
                    break;
                }

                const toolReplies: CanvasAgentProtocolMessage[] = [];
                const hasChoiceCall = extracted.calls.some((call) => call.name === "present_choices");
                const newCards: AssistantCard[] = [];
                let needFollowUp = false;

                for (const call of extracted.calls) {
                    const args = call.arguments;
                    if (hasChoiceCall && call.name !== "present_choices") {
                        toolReplies.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify({ ok: false, skipped: true, note: "本轮先等用户完成选项选择，本工具未执行" }) });
                        continue;
                    }
                    if (call.name === "present_choices") {
                        const questions = (Array.isArray(args.questions) ? args.questions : [])
                            .filter((item): item is Record<string, unknown> => isRecord(item) && typeof item.question === "string" && Boolean(item.question.trim()) && Array.isArray(item.options))
                            .slice(0, 4)
                            .map((item) => ({
                                question: String(item.question).trim(),
                                hint: typeof item.hint === "string" ? item.hint : undefined,
                                options: (item.options as unknown[]).map((option) => String(option || "").trim()).filter(Boolean).slice(0, 8),
                            }))
                            .filter((item) => item.options.length >= 2);
                        if (questions.length) newCards.push({ kind: "choice", id: nanoid(), questions });
                        toolReplies.push({
                            role: "tool",
                            toolCallId: call.id,
                            name: call.name,
                            content: JSON.stringify(questions.length
                                ? { ok: true, note: "选项卡已展示，请停止本轮，等用户选择后继续" }
                                : { ok: false, message: "题目参数无效（每题至少两个选项）" }),
                        });
                        continue;
                    }
                    if (call.name === "suggest_prompt" && typeof args.prompt === "string" && args.prompt.trim()) {
                        newCards.push({ kind: "suggestion", id: nanoid(), prompt: args.prompt.trim() });
                        toolReplies.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify({ ok: true, note: "提示词建议卡已展示给用户" }) });
                    } else if (call.name === "generate_image" && typeof args.prompt === "string" && args.prompt.trim()) {
                        const count = Math.max(1, Math.min(4, Number(args.count) || 1));
                        const size = typeof args.size === "string" && ASPECT_SIZES.includes(args.size) ? args.size : undefined;
                        newCards.push({
                            kind: "confirm",
                            id: nanoid(),
                            prompt: args.prompt.trim(),
                            count,
                            size: size || latestRef.current.size,
                            references: input.references,
                            state: "pending",
                        });
                        toolReplies.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify({ ok: true, 参考图数量: input.references.length, note: "生成确认卡已展示，等用户点确认后才会提交" }) });
                    } else if (call.name === "read_skill_file") {
                        const skillId = String(args.skillId || "");
                        const path = String(args.path || "");
                        const skillSource = activeSkillSourcesRef.current.get(skillId);
                        if (!skillSource) {
                            toolReplies.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify({ ok: false, code: "skill_not_active", message: "只能读取当前激活 Skill 的文件" }) });
                        } else {
                            try {
                                const token = useUserStore.getState().token || "";
                                if (skillSource === "user" && !token) throw new Error("请先登录再读取 Skill 文件");
                                const file = skillSource === "system" ? await fetchSystemAgentSkillFile(skillId, path) : await fetchUserAgentSkillFile(token, skillId, path);
                                toolReplies.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify({ ok: true, path: file.path, content: file.content }) });
                            } catch (error) {
                                toolReplies.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify({ ok: false, message: errorText(error) }) });
                            }
                        }
                        needFollowUp = true;
                    } else {
                        toolReplies.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify({ ok: false, message: "无法识别的参数" }) });
                    }
                }

                // 收集齐本轮所有 tool 响应后一次性写入，避免中途异常留下未应答 tool_calls 卡死后续会话
                protocolRef.current.push({ role: "assistant", content: extracted.reply, toolCalls: extracted.calls.map((call) => ({ id: call.id, name: call.name, arguments: call.arguments })) }, ...toolReplies);
                patchMessage(assistantId, (item) => ({ ...item, cards: [...item.cards, ...newCards] }));
                if (!needFollowUp) {
                    patchMessage(assistantId, (item) => ({ ...item, text: item.text || extracted.reply }));
                    break;
                }

                prefix = extracted.reply ? `${extracted.reply}\n` : prefix;
                patchMessage(assistantId, (item) => ({ ...item, text: prefix }));
                turn = await requestOnce(false, prefix);
            }

            protocolRef.current = trimProtocol(protocolRef.current);
            patchMessage(assistantId, (item) => ({ ...item, streaming: false }));
        } catch (error) {
            protocolRef.current = trimProtocol(protocolRef.current);
            if (controller.signal.aborted) {
                patchMessage(assistantId, (item) => ({ ...item, text: item.text || "已停止本次回复", streaming: false }));
            } else {
                patchMessage(assistantId, (item) => ({ ...item, streaming: false, error: errorText(error) }));
            }
        } finally {
            // 只允许清理自己的句柄，避免已中止旧会话的 finally 清掉新会话正在进行的请求
            if (abortRef.current === controller) {
                abortRef.current = null;
                setRunning(false);
            }
        }
    }, [patchMessage]);

    const stop = useCallback(() => {
        abortRef.current?.abort();
    }, []);

    const updateCard = useCallback((messageId: string, cardId: string, updater: (card: AssistantCard) => AssistantCard) => {
        setMessages((current) => current.map((item) => (item.id === messageId ? { ...item, cards: item.cards.map((card) => (card.id === cardId ? updater(card) : card)) } : item)));
    }, []);

    const confirmGenerate = useCallback((messageId: string, cardId: string) => {
        if (confirmedCardsRef.current.has(cardId)) return;
        const card = lastMessagesRef.current.find((entry) => entry.id === messageId)?.cards.find((entry) => entry.id === cardId);
        if (!card || card.kind !== "confirm" || card.state !== "pending") return;
        confirmedCardsRef.current.add(cardId);
        const submitCard = (refs: ReferenceImage[]) => {
            const ok = latestRef.current.onGenerate({ prompt: card.prompt, count: card.count, size: card.size, references: refs });
            if (ok) updateCard(messageId, cardId, (entry) => (entry.kind === "confirm" ? { ...entry, state: "submitted" } : entry));
            else {
                confirmedCardsRef.current.delete(cardId);
                message.info("本次提交未受理（未重复创建任务），可稍后重新确认");
            }
        };
        void resolveRefData(card.references)
            .then((refs) => {
                const valid = refs.filter((r) => Boolean(r.dataUrl));
                if (card.references.length && !valid.length) {
                    confirmedCardsRef.current.delete(cardId);
                    message.warning("原参考图已读取不到，请换一张图重新生成");
                    return;
                }
                submitCard(valid);
            })
            .catch(() => confirmedCardsRef.current.delete(cardId));
    }, [message, updateCard]);

    const cancelCard = useCallback((messageId: string, cardId: string) => {
        updateCard(messageId, cardId, (card) => (card.kind === "confirm" ? { ...card, state: "cancelled" } : card));
    }, [updateCard]);

    const submitChoice = useCallback((messageId: string, cardId: string, answers: string[]) => {
        if (submittedChoiceRef.current.has(cardId)) return;
        const card = lastMessagesRef.current.find((entry) => entry.id === messageId)?.cards.find((entry) => entry.id === cardId);
        if (!card || card.kind !== "choice" || card.answers) return;
        const turnContext = lastTurnRef.current;
        submittedChoiceRef.current.add(cardId);
        updateCard(messageId, cardId, (entry) => (entry.kind === "choice" ? { ...entry, answers } : entry));
        void resolveRefData(turnContext.references).then((refs) => {
            const valid = refs.filter((r) => Boolean(r.dataUrl));
            if (turnContext.references.length && !valid.length) message.warning("原参考图已无法恢复，本次按文字继续，生成前请检查确认卡");
            return send({ text: answers.join("\n"), ...turnContext, references: valid }, true);
        });
    }, [send, updateCard]);

    const resetEmptySession = () => {
        abortRef.current?.abort();
        abortRef.current = null;
        setRunning(false);
        protocolRef.current = [];
        confirmedCardsRef.current.clear();
        submittedChoiceRef.current.clear();
        lastMessagesRef.current = [];
        setMessages([]);
    };

    const newSession = useCallback(() => {
        persistNow();
        resetEmptySession();
        activeSessionIdRef.current = nanoid();
        setActiveSessionId(activeSessionIdRef.current);
    }, [persistNow]);

    const openSession = useCallback((id: string) => {
        if (id === activeSessionIdRef.current) return;
        persistNow();
        const target = sessionsRef.current.find((s) => s.id === id);
        if (!target) return;
        resetEmptySession();
        activeSessionIdRef.current = target.id;
        setActiveSessionId(target.id);
        protocolRef.current = target.protocol || [];
        lastTurnRef.current = target.lastTurn || lastTurnRef.current;
        lastMessagesRef.current = target.messages.map((m) => ({ ...m, streaming: false }));
        setMessages(lastMessagesRef.current);
    }, [persistNow]);

    const deleteSession = useCallback((id: string) => {
        const next = sessionsRef.current.filter((s) => s.id !== id);
        sessionsRef.current = next;
        setSessions(next);
        void sessionStore.setItem("list", next).catch(() => {});
        if (id === activeSessionIdRef.current) {
            resetEmptySession();
            activeSessionIdRef.current = nanoid();
            setActiveSessionId(activeSessionIdRef.current);
        }
    }, []);

    return { messages, running, sessions, activeSessionId, send, stop, confirmGenerate, cancelCard, submitChoice, newSession, openSession, deleteSession };
}
