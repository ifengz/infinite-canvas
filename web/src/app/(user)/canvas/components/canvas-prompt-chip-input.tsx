"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Image } from "antd";
import { FileText, Image as ImageIcon, Music2, Video, Wrench } from "lucide-react";
import type { canvasThemes } from "@/lib/canvas-theme";
import { fetchPrompts, type Prompt } from "@/services/api/prompts";
import type { AgentSkill } from "@/services/api/agent-skills";
import { useAgentSkillStore, visualSkills } from "@/stores/use-agent-skill-store";
import { useCreationTheme } from "@/stores/use-theme-store";
import { MAX_CANVAS_AGENT_SKILLS, type CanvasAgentSkillSelection } from "../types";
import { remapPromptReferences, type CanvasResourceReference } from "../utils/canvas-resource-references";

type CanvasPromptChipInputProps = {
    value: string;
    references: CanvasResourceReference[];
    canvasPicker?: { list: () => CanvasResourceReference[]; connect: (id: string) => CanvasResourceReference[] | undefined };
    onChange: (value: string) => void;
    onReferenceIdsChange?: (nodeIds: string[]) => void;
    onSubmit?: (value?: string, referenceIds?: string[]) => void;
    submitShortcut?: "enter" | "ctrl-enter" | "both";
    onPasteImage?: (file: File) => void | Promise<string | undefined>;
    pendingReferences?: CanvasResourceReference[];
    skills?: CanvasAgentSkillSelection[];
    quickInsert?: boolean | "text";
    onSkillSelect?: (skill: CanvasAgentSkillSelection) => void;
    skillFilter?: (skill: AgentSkill) => boolean;
    onSkillRemove?: (id: string, source: CanvasAgentSkillSelection["source"]) => void;
    readOnly?: boolean;
    className?: string;
    style?: CSSProperties;
    placeholder?: string;
    placeholderClassName?: string;
};

type MentionState = {
    trigger: "@" | "/";
    query: string;
    rect: DOMRect | null;
};

type Shortcut = Prompt | (CanvasAgentSkillSelection & { description: string; content: string });
type MenuItem = CanvasResourceReference | Shortcut;

type PromptToken =
    | { type: "text"; value: string }
    | { type: "reference"; label: string };

export function CanvasPromptChipInput({ value, references, canvasPicker, onChange, onReferenceIdsChange, onSubmit, submitShortcut = "enter", onPasteImage, pendingReferences, skills, quickInsert, onSkillSelect, skillFilter, onSkillRemove, readOnly, className, style, placeholder, placeholderClassName }: CanvasPromptChipInputProps) {
    const theme = useCreationTheme();
    const editorRef = useRef<HTMLDivElement>(null);
    const caretRangeRef = useRef<Range | null>(null);
    const skillIconRef = useRef<SVGSVGElement>(null);
    const composingRef = useRef(false);
    const [isComposing, setIsComposing] = useState(false);
    const lastEmittedRef = useRef(value);
    const [mention, setMention] = useState<MentionState | null>(null);
    const menuId = useId();
    const keyword = mention?.trigger === "/" ? mention.query : undefined;
    const includeSkills = quickInsert === "text" || Boolean(onSkillSelect && (skills?.length || 0) < MAX_CANVAS_AGENT_SKILLS);
    const [shortcuts, setShortcuts] = useState<{ keyword: string; items: Shortcut[]; error: string; pending: number }>();
    useEffect(() => {
        if (keyword === undefined) return;
        let cancelled = false;
        const finish = (items: Shortcut[], error = "") => {
            if (cancelled) return;
            setShortcuts((current) => current?.keyword === keyword ? {
                keyword, items: [...current.items, ...items], pending: current.pending - 1,
                error: [current.error, error].filter(Boolean).join("，"),
            } : current);
        };
        setShortcuts({ keyword, items: [], error: "", pending: includeSkills ? 2 : 1 });
        if (includeSkills) {
            const match = (skill: typeof visualSkills[number]) => skill.enabled
                && (!skillFilter || skillFilter(skill))
                && !skills?.some((item) => item.id === skill.id && item.source === skill.source)
                && `${skill.name} ${skill.description}`.toLowerCase().includes(keyword.toLowerCase());
            if (quickInsert === "text") finish(visualSkills.filter(match));
            else useAgentSkillStore.getState().loadSkills().then(() => {
                const { systemSkills, userSkills } = useAgentSkillStore.getState();
                finish([...userSkills, ...systemSkills].filter(match));
            }, () => finish([], "技能加载失败"));
        }
        const timer = window.setTimeout(() => {
            fetchPrompts({ keyword, page: 1, pageSize: 12 }).then((result) => finish(result.items), () => finish([], "提示词加载失败"));
        }, 180);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [keyword, includeSkills, quickInsert, skills, skillFilter]);
    const [activeIndex, setActiveIndex] = useState(0);
    const [imagePreview, setImagePreview] = useState<string | null>(null);
    const [pastedIds, setPastedIds] = useState<string[]>([]);
    const activeReferences = useMemo(() => references.filter((reference) => reference.active), [references]);
    const referenceByLabel = useMemo(() => new Map(activeReferences.map((reference) => [reference.label, reference])), [activeReferences]);
    const activeLabels = useMemo(() => Array.from(new Set(activeReferences.map((reference) => reference.label))).sort((left, right) => right.length - left.length), [activeReferences]);
    const tokens = useMemo(() => parsePromptTokens(value, activeLabels), [activeLabels, value]);
    const extraReferences = useMemo(() => mention?.trigger === "@" ? canvasPicker?.list() : undefined, [canvasPicker, mention?.trigger]);
    const candidates = useMemo<MenuItem[]>(() => {
        if (!mention) return [];
        if (mention.trigger === "/") return shortcuts?.keyword === mention.query ? shortcuts.items : [];
        const query = mention.query.trim().toLowerCase();
        const matches = (reference: CanvasResourceReference) => !query || `${reference.label} ${reference.title} ${reference.kind} ${reference.text || ""}`.toLowerCase().includes(query);
        const results = activeReferences.filter(matches);
        if (extraReferences) results.push(...extraReferences.filter(matches).slice(0, 24));
        return results;
    }, [activeReferences, extraReferences, mention, shortcuts]);
    const status = keyword === undefined ? (extraReferences && !candidates.length ? "没有匹配的画布素材" : "") : shortcuts?.keyword !== keyword ? "搜索中…" : shortcuts.error || (candidates.length ? "" : shortcuts.pending ? "搜索中…" : "没有匹配项");
    const menuOpen = Boolean(mention && (candidates.length || status));
    const selectedIndex = Math.min(activeIndex, candidates.length - 1);

    useLayoutEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        if (document.activeElement === editor && value === lastEmittedRef.current) return;
        editor.textContent = "";
        if (skillIconRef.current) skills?.forEach((skill) => editor.append(createSkillChip(skill, theme, skillIconRef.current!), document.createTextNode("\uFEFF")));
        tokens.forEach((token) => {
            if (token.type === "text") {
                editor.append(document.createTextNode(token.value));
                return;
            }
            const reference = referenceByLabel.get(token.label.replace(/^@/, ""));
            if (reference) { const chip = createReferenceChip(reference, theme, setImagePreview); chip.dataset.refLabel = token.label; editor.append(chip); }
            else editor.append(document.createTextNode(token.label));
        });
        lastEmittedRef.current = value;
    }, [referenceByLabel, skills, theme, tokens, value]);

    useLayoutEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        editor.querySelectorAll<HTMLElement>("[data-pending-reference='true']").forEach(removeReferenceChip);
        pendingReferences?.forEach((reference) => appendReferenceChip(editor, reference, theme, setImagePreview, true, caretRangeRef.current));
    }, [pendingReferences, theme]);

    const emitChange = (nextValue: string) => {
        lastEmittedRef.current = nextValue;
        onChange(nextValue);
        if (editorRef.current) onReferenceIdsChange?.(referenceIdsFromEditor(editorRef.current));
    };

    const commitPendingReferences = () => {
        const editor = editorRef.current;
        const pendingChips = editor?.querySelectorAll<HTMLElement>("[data-pending-reference='true']");
        pendingChips?.forEach((chip) => delete chip.dataset.pendingReference);
        const nextValue = editor ? serializePromptEditor(editor) : value;
        const referenceIds = editor ? referenceIdsFromEditor(editor) : [];
        if (pendingChips?.length) emitChange(nextValue);
        return { value: nextValue, referenceIds };
    };

    useLayoutEffect(() => {
        const editor = editorRef.current;
        if (!editor || !pastedIds.length) return;
        const ready = activeReferences.filter((item) => pastedIds.includes(item.nodeId));
        if (!ready.length) return;
        const currentIds = referenceIdsFromEditor(editor);
        const selection = document.activeElement === editor ? window.getSelection() : null;
        const caret = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
        ready.forEach((item) => {
            if (!currentIds.includes(item.nodeId)) appendReferenceChip(editor, item, theme, setImagePreview, false, caret);
        });
        if (caret && selection && editor.contains(caret.startContainer)) {
            selection.removeAllRanges();
            selection.addRange(caret);
        }
        editor.querySelectorAll<HTMLElement>("[data-pending-reference]").forEach((chip) => delete chip.dataset.pendingReference);
        emitChange(serializePromptEditor(editor));
        setPastedIds((ids) => ids.filter((id) => !ready.some((item) => item.nodeId === id)));
    }, [activeReferences, pastedIds, theme]);

    const closeMention = () => {
        setMention(null);
        setShortcuts(undefined);
        setActiveIndex(0);
    };

    const syncMention = () => {
        const selection = window.getSelection();
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        if (composingRef.current || !range?.collapsed || !editorRef.current?.contains(range.startContainer)) return closeMention();
        caretRangeRef.current = range.cloneRange();
        const text = textBeforeCaret();
        const slash = quickInsert && /(?:^|\s)\/([^\s/@]*)$/.exec(text);
        const match = slash || /@([^\s@]*)$/.exec(text);
        if (!match || (!slash && !activeReferences.length && !canvasPicker)) {
            closeMention();
            return;
        }
        setMention({
            trigger: slash ? "/" : "@",
            query: match[1] || "",
            rect: getCaretRect(),
        });
        setActiveIndex(0);
    };

    const syncFromEditor = () => {
        const editor = editorRef.current;
        if (!editor) return;
        if (isEmptyEditorPlaceholder(editor)) editor.replaceChildren();
        const skillKeys = new Set(Array.from(editor.querySelectorAll<HTMLElement>("[data-skill-id]")).map((chip) => `${chip.dataset.skillSource}:${chip.dataset.skillId}`));
        skills?.forEach((skill) => {
            if (!skillKeys.has(`${skill.source}:${skill.id}`)) onSkillRemove?.(skill.id, skill.source);
        });
        emitChange(serializePromptEditor(editor));
        syncMention();
    };

    const insertItem = (item: MenuItem) => {
        const editor = editorRef.current;
        const range = caretRangeRef.current;
        if (!editor || !mention || !range || !editor.contains(range.startContainer)) return closeMention();
        editor.normalize();
        const command = mention.trigger + mention.query;
        const start = range.startOffset - command.length;
        if (!(range.startContainer instanceof Text) || start < 0 || range.startContainer.data.slice(start, range.startOffset) !== command) return closeMention();
        let nextReferences: CanvasResourceReference[] | undefined;
        if ("nodeId" in item && !item.active) {
            const id = item.nodeId;
            nextReferences = canvasPicker?.connect(id);
            const connected = nextReferences?.find(reference => reference.nodeId === id);
            if (!connected) return closeMention();
            item = connected;
        }
        range.setStart(range.startContainer, start);
        const text = "prompt" in item ? item.prompt : quickInsert === "text" && "name" in item ? item.content : undefined;
        if (text !== undefined) {
            window.getSelection()?.removeAllRanges();
            window.getSelection()?.addRange(range);
            if (document.execCommand("insertText", false, text)) return closeMention();
        }
        range.deleteContents();
        const tail = document.createTextNode(text ?? " ");
        range.insertNode(tail);
        if ("nodeId" in item) {
            const chip = createReferenceChip(item, theme, setImagePreview);
            tail.before(" ", chip);
            if (nextReferences && activeReferences.length) {
                chip.dataset.refLabel = `@[${menuId}]`;
                const previous = serializePromptEditor(editor);
                const remapped = remapPromptReferences(previous, activeReferences, nextReferences);
                if (remapped !== previous) {
                    closeMention();
                    onChange(remapped.replace(chip.dataset.refLabel, `@${item.label}`));
                    return;
                }
            }
            chip.dataset.refLabel = `@${item.label}`;
        } else if ("name" in item && onSkillSelect && skillIconRef.current) {
            const skill = { id: item.id, name: item.name, source: item.source };
            tail.before(createSkillChip(skill, theme, skillIconRef.current));
            onSkillSelect(skill);
        }
        range.setStart(tail, tail.length);
        range.collapse(true);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
        closeMention();
        emitChange(serializePromptEditor(editor));
    };

    const showPlaceholder = !isComposing && !value.trim() && !pendingReferences?.length && !skills?.length;

    return (
        <div className="relative w-full">
            <Wrench ref={skillIconRef} className="hidden size-3.5 shrink-0" aria-hidden />
            {showPlaceholder && placeholder ? (
                <div className={`pointer-events-none absolute left-3 top-2 text-sm leading-5 ${placeholderClassName || ""}`} style={{ color: theme.node.placeholder }}>
                    {placeholder}
                </div>
            ) : null}

            <div
                ref={editorRef}
                contentEditable={!readOnly}
                suppressContentEditableWarning
                role="textbox"
                aria-multiline="true"
                aria-readonly={readOnly}
                aria-label={placeholder}
                aria-autocomplete="list"
                aria-controls={menuOpen ? menuId : undefined}
                aria-activedescendant={menuOpen && selectedIndex >= 0 ? `${menuId}-${selectedIndex}` : undefined}
                className={`${className || ""} overflow-y-auto whitespace-pre-wrap break-words outline-none [&_[data-pending-reference=true]]:opacity-50`}
                style={{ ...style, cursor: "text" }}
                onFocus={commitPendingReferences}
                onPointerDown={commitPendingReferences}
                onInput={(event) => {
                    if (composingRef.current) return;
                    const selection = window.getSelection();
                    const node = selection?.anchorNode;
                    // 浏览器在末行光标前保留的独立换行节点只是占位。
                    if (selection?.isCollapsed && selection.anchorOffset === 0 && node instanceof Text && node.data === "\n" && node === event.currentTarget.lastChild) node.data = "\uFEFF";
                    syncFromEditor();
                }}
                onCopy={(event) => {
                    const selection = window.getSelection();
                    if (!selection?.rangeCount) return;
                    event.preventDefault();
                    event.clipboardData.setData("text/plain", serializePromptNodes(selection.getRangeAt(0).cloneContents().childNodes).replace(/\uFEFF/g, ""));
                }}
                onPaste={(event) => {
                    const image = Array.from(event.clipboardData.files).find((file) => file.type.startsWith("image/"));
                    if (image && onPasteImage) {
                        event.preventDefault();
                        void Promise.resolve(onPasteImage(image)).then((id) => {
                            if (id) setPastedIds((ids) => [...ids, id]);
                        });
                        return;
                    }
                    const text = event.clipboardData.getData("text/plain");
                    if (!text) return;

                    event.preventDefault();

                    const selection = window.getSelection();
                    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
                    if (!range) return;

                    range.deleteContents();

                    const textNode = document.createTextNode(text);
                    range.insertNode(textNode);
                    range.setStartAfter(textNode);
                    range.collapse(true);
                    selection?.removeAllRanges();
                    selection?.addRange(range);

                    syncFromEditor();
                }}
                onCompositionStart={() => {
                    closeMention();
                    composingRef.current = true;
                    setIsComposing(true);
                }}
                onCompositionEnd={() => {
                    composingRef.current = false;
                    setIsComposing(false);
                    syncFromEditor();
                }}
                onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                    event.stopPropagation();
                    const committed = commitPendingReferences();

                    const nativeEvent = event.nativeEvent;
                    const isComposing = composingRef.current || nativeEvent.isComposing || nativeEvent.keyCode === 229;
                    if (isComposing) return;
                    if (quickInsert && event.key === "Enter" && event.repeat && !event.shiftKey) {
                        event.preventDefault();
                        return;
                    }

                    if (menuOpen) {
                        if (event.key === "Escape") {
                            event.preventDefault();
                            closeMention();
                            return;
                        }
                        if (event.key === "Enter" && !event.shiftKey) {
                            event.preventDefault();
                            if (selectedIndex >= 0) insertItem(candidates[selectedIndex]);
                            return;
                        }
                    }
                    if (candidates.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                        event.preventDefault();
                        const step = event.key === "ArrowDown" ? 1 : -1;
                        setActiveIndex((index) => (index + step + candidates.length) % candidates.length);
                        return;
                    }

                    const deletedChip = (event.key === "Backspace" || event.key === "Delete") ? deleteAdjacentChip(event.key) : null;
                    if (deletedChip) {
                        event.preventDefault();
                        requestAnimationFrame(syncFromEditor);
                        return;
                    }

                    const shortcut = event.ctrlKey ? "ctrl-enter" : "enter";
                    if (event.key === "Enter" && !event.shiftKey && !event.metaKey && onSubmit && (submitShortcut === shortcut || submitShortcut === "both")) {
                        event.preventDefault();
                        onSubmit(committed.value, committed.referenceIds);
                        return;
                    }

                    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) requestAnimationFrame(syncMention);
                }}
                onPointerUp={() => {
                    requestAnimationFrame(syncMention);
                }}
                onBlur={() => {
                    window.setTimeout(closeMention, 120);
                }}
            />

            {mention && menuOpen ? (
                <MentionMenu
                    id={menuId}
                    status={status}
                    rect={mention.rect}
                    items={candidates}
                    activeIndex={selectedIndex}
                    theme={theme}
                    onSelect={insertItem}
                />
            ) : null}

            {imagePreview ? (
                <Image.PreviewGroup
                    items={[{ src: imagePreview, alt: "引用图片预览" }]}
                    preview={{
                        open: true,
                        onOpenChange: (open) => {
                            if (!open) setImagePreview(null);
                        },
                    }}
                />
            ) : null}
        </div>
    );
}

function MentionMenu({
    id,
    status,
    rect,
    items,
    activeIndex,
    theme,
    onSelect,
}: {
    id: string;
    status: string;
    rect: DOMRect | null;
    items: MenuItem[];
    activeIndex: number;
    theme: (typeof canvasThemes)[keyof typeof canvasThemes];
    onSelect: (item: MenuItem) => void;
}) {
    const selectedRef = useRef(false);
    const activeItemRef = useRef<HTMLButtonElement | null>(null);

    useEffect(() => {
        activeItemRef.current?.scrollIntoView({ block: "nearest" });
    }, [activeIndex, items]);

    const selectItem = (item: MenuItem) => {
        if (selectedRef.current) return;
        selectedRef.current = true;
        onSelect(item);
    };
    const stopCanvasInteraction = (event: PointerEvent | MouseEvent) => {
        event.stopPropagation();
    };
    const menuWidth = Math.min(items[0] && "nodeId" in items[0] ? 256 : 340, window.innerWidth - 16);
    const maxMenuHeight = 224;
    const menuHeight = Math.min(maxMenuHeight, items.length * 48 + 10 + (status ? 32 : 0));
    const gap = 6;
    const anchor = rect || new DOMRect(16, 16, 0, 0);
    const left = clamp(anchor.left, 8, window.innerWidth - menuWidth - 8);
    const showAbove = anchor.bottom + gap + menuHeight > window.innerHeight && anchor.top - gap - menuHeight >= 8;
    const top = clamp(showAbove ? anchor.top - gap - menuHeight : anchor.bottom + gap, 8, window.innerHeight - menuHeight - 8);

    return createPortal(
        <div
            id={id}
            role="listbox"
            aria-label="快捷插入"
            data-canvas-resource-mention-menu="true"
            className="fixed z-[1100] max-h-56 overflow-y-auto rounded-xl border p-1 shadow-2xl backdrop-blur-md"
            style={{
                width: menuWidth,
                left,
                top,
                background: theme.toolbar.panel,
                borderColor: theme.toolbar.border,
                color: theme.node.text,
            }}
            onPointerDown={stopCanvasInteraction}
            onMouseDown={stopCanvasInteraction}
            onClick={(event) => {
                event.stopPropagation();
            }}
        >
            {status && <div role="status" className="px-2 py-2 text-xs opacity-70">{status}</div>}
            {items.map((item, index) => (
                <button
                    key={"name" in item ? `${item.source}:${item.id}` : item.id}
                    id={`${id}-${index}`}
                    role="option"
                    aria-selected={index === activeIndex}
                    tabIndex={-1}
                    ref={index === activeIndex ? activeItemRef : undefined}
                    type="button"
                    className="flex h-12 w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition hover:brightness-110"
                    style={{
                        background: index === activeIndex ? theme.toolbar.activeBg : "transparent",
                        color: index === activeIndex ? theme.toolbar.activeText : theme.node.text,
                    }}
                    onPointerDown={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        selectItem(item);
                    }}
                    onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        selectItem(item);
                    }}
                >
                    {"nodeId" in item ? <ReferencePreview reference={item} /> : "name" in item ? <Wrench className="size-4 shrink-0" /> : <FileText className="size-4 shrink-0" />}
                    <span className="min-w-0 flex-1 text-xs leading-4">
                        <span className="block truncate font-medium">{"nodeId" in item ? item.active ? item.label : item.title : "name" in item ? item.name : item.title}</span>
                        <span className="block truncate opacity-65">{"nodeId" in item ? item.text || item.title : "name" in item ? item.description : item.prompt}</span>
                    </span>
                    {"nodeId" in item && !item.active && <span className="shrink-0 text-xs opacity-65">连线引用</span>}
                    {!("nodeId" in item) && <span className="shrink-0 text-xs opacity-65">{"name" in item ? (item.source === "system" ? "通用" : "我的") : "提示词"}</span>}
                </button>
            ))}
        </div>,
        document.body,
    );
}

function ReferencePreview({ reference }: { reference: CanvasResourceReference }) {
    if (reference.kind === "image" && reference.previewUrl) {
        return <img src={reference.previewUrl} alt="" className="size-9 shrink-0 rounded-md object-cover" />;
    }
    if (reference.kind === "video" && reference.previewUrl) {
        return <video src={reference.previewUrl} className="size-9 shrink-0 rounded-md bg-black object-cover" muted preload="metadata" />;
    }
    const Icon = reference.kind === "audio" ? Music2 : reference.kind === "video" ? Video : reference.kind === "image" ? ImageIcon : FileText;
    return (
        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-black/10">
            <Icon className="size-4" />
        </span>
    );
}

function createReferenceChip(
    reference: CanvasResourceReference,
    theme: (typeof canvasThemes)[keyof typeof canvasThemes],
    onImagePreview: (url: string) => void,
) {
    const wrapper = document.createElement("span");
    wrapper.contentEditable = "false";
    wrapper.dataset.refLabel = reference.label;
    wrapper.dataset.refNodeId = reference.nodeId;
    if (reference.kind === "image" && reference.previewUrl) {
        const image = document.createElement("img");
        image.src = reference.previewUrl;
        image.alt = reference.title;
        image.className = "size-6 rounded object-cover";
        wrapper.className = "mx-px inline-flex size-6 items-center justify-center overflow-hidden rounded align-middle";
        wrapper.appendChild(image);
        wrapper.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            onImagePreview(reference.previewUrl || "");
        });
        return wrapper;
    }

    wrapper.className = "mx-px inline-flex h-6 max-w-40 items-center justify-center overflow-hidden rounded-md border px-1 text-xs leading-none align-middle";
    wrapper.style.background = theme.toolbar.panel;
    wrapper.style.borderColor = theme.node.stroke;
    wrapper.style.color = theme.node.text;
    wrapper.title = reference.text || reference.title;
    const text = document.createElement("span");
    text.className = "block truncate";
    text.textContent = reference.kind === "text" ? reference.text || reference.title : reference.label;
    wrapper.appendChild(text);
    return wrapper;
}

function createSkillChip(skill: CanvasAgentSkillSelection, theme: (typeof canvasThemes)[keyof typeof canvasThemes], wrenchIcon: SVGSVGElement) {
    const wrapper = document.createElement("span");
    wrapper.contentEditable = "false";
    wrapper.dataset.skillId = skill.id;
    wrapper.dataset.skillSource = skill.source;
    wrapper.className = "mx-px inline-flex h-6 max-w-48 items-center gap-1 overflow-hidden rounded-md border px-1.5 text-xs font-medium leading-none align-middle";
    wrapper.style.background = theme.toolbar.panel;
    wrapper.style.borderColor = theme.node.stroke;
    wrapper.style.color = theme.node.text;
    wrapper.title = skill.name;
    const icon = wrenchIcon.cloneNode(true) as SVGSVGElement;
    icon.classList.remove("hidden");
    const text = document.createElement("span");
    text.className = "block truncate";
    text.textContent = skill.name;
    wrapper.append(icon, text);
    return wrapper;
}

function appendReferenceChip(
    editor: HTMLElement,
    reference: CanvasResourceReference,
    theme: (typeof canvasThemes)[keyof typeof canvasThemes],
    onImagePreview: (url: string) => void,
    pending = false,
    caret?: Range | null,
) {
    const chip = createReferenceChip(reference, theme, onImagePreview);
    if (pending) chip.dataset.pendingReference = "true";
    if (caret && editor.contains(caret.startContainer)) {
        const trailingSpace = document.createTextNode(" ");
        caret.insertNode(trailingSpace);
        trailingSpace.before(" ", chip);
        caret.setStartAfter(trailingSpace);
        caret.collapse(true);
        return;
    }
    let line = editor;
    while (true) {
        let last = line.lastChild;
        while (last?.nodeType === Node.TEXT_NODE && !last.textContent) last = last.previousSibling;
        if (last instanceof HTMLElement && (last.tagName === "DIV" || last.tagName === "P")) {
            line = last;
            continue;
        }
        if (last instanceof HTMLBRElement) last.remove();
        break;
    }
    line.append(document.createTextNode(" "), chip, document.createTextNode(" "));
    editor.scrollTop = editor.scrollHeight;
}

function removeReferenceChip(chip: HTMLElement) {
    const parent = chip.parentElement;
    const previousSibling = chip.previousSibling;
    const nextSibling = chip.nextSibling;
    if (previousSibling?.nodeType === Node.TEXT_NODE) previousSibling.textContent = (previousSibling.textContent || "").replace(/[ \u00A0]$/, "");
    if (nextSibling?.nodeType === Node.TEXT_NODE) nextSibling.textContent = (nextSibling.textContent || "").replace(/^[ \u00A0]/, "");
    chip.remove();
    parent?.normalize();
}

function referenceIdsFromEditor(editor: HTMLElement) {
    return Array.from(new Set(Array.from(editor.querySelectorAll<HTMLElement>("[data-ref-node-id]")).map((chip) => chip.dataset.refNodeId).filter((id): id is string => Boolean(id))));
}

function serializePromptEditor(editor: HTMLElement) {
    return serializePromptNodes(editor.childNodes).replace(/\uFEFF/g, "");
}

function isEmptyEditorPlaceholder(editor: HTMLElement) {
    if (editor.childNodes.length !== 1) return false;
    const child = editor.firstChild;
    if (!(child instanceof HTMLElement)) return false;
    if (child.tagName === "BR") return true;
    return (child.tagName === "DIV" || child.tagName === "P")
        && child.childNodes.length <= 1
        && (!child.firstChild || child.firstChild instanceof HTMLBRElement);
}

function serializePromptNodes(nodes: NodeListOf<ChildNode>, state = { text: "", emptyLine: true, pendingBr: false }, group = { hasContent: false, afterBlock: false }) {
    // BR 延后到下一段行内内容再输出，块边界负责换行并丢弃行末占位 BR。
    nodes.forEach((node) => {
        const element = node instanceof HTMLElement ? node : null;
        const text = node.nodeType === Node.TEXT_NODE ? node.textContent || "" : element?.dataset.refLabel;
        const block = element?.tagName === "DIV" || element?.tagName === "P";
        const br = element?.tagName === "BR";
        if (!text && !block && !br && !element?.dataset.skillId) {
            if (element) serializePromptNodes(element.childNodes, state, group);
            return;
        }
        if (block || group.afterBlock) {
            if (group.hasContent && (state.emptyLine || !state.text.endsWith("\n"))) state.text += "\n";
            state.pendingBr = false;
            state.emptyLine = true;
            group.afterBlock = false;
        }
        if (block) {
            serializePromptNodes(element!.childNodes, state);
            state.pendingBr = false;
            group.afterBlock = true;
        } else {
            if (state.pendingBr) {
                state.text += "\n";
                state.emptyLine = true;
            }
            state.pendingBr = br;
            if (text) {
                state.text += text;
                state.emptyLine = false;
            }
        }
        group.hasContent = true;
    });
    return state.text;
}

function deleteAdjacentChip(key: string) {
    const selection = window.getSelection();
    if (!selection?.rangeCount || !selection.isCollapsed) return false;
    const range = selection.getRangeAt(0);
    const target = adjacentReferenceNode(range, key);
    if (!target) return false;
    target.parentNode?.normalize();
    const previousSibling = target.previousSibling;
    const nextSibling = target.nextSibling;
    if (previousSibling?.nodeType === Node.TEXT_NODE) previousSibling.textContent = (previousSibling.textContent || "").replace(/[ \u00A0]$/, "");
    if (nextSibling?.nodeType === Node.TEXT_NODE) nextSibling.textContent = (nextSibling.textContent || "").replace(/^[ \u00A0]/, "");
    const nextCaretNode = document.createTextNode("");
    target.replaceWith(nextCaretNode);
    range.setStart(nextCaretNode, 0);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
}

function adjacentReferenceNode(range: Range, key: string) {
    const container = range.startContainer;
    const offset = range.startOffset;
    const previous = key === "Backspace";
    if (container.nodeType === Node.TEXT_NODE) {
        const text = container.textContent || "";
        if ((previous && offset > 0) || (!previous && offset < text.length)) return null;
        return findReferenceSibling(container, previous);
    }
    const children = Array.from(container.childNodes);
    return findReferenceSibling(children[previous ? offset - 1 : offset] || container, previous, true);
}

function findReferenceSibling(node: Node, previous: boolean, includeSelf = false): HTMLElement | null {
    let current: Node | null = includeSelf ? node : previous ? node.previousSibling : node.nextSibling;
    while (current && current.nodeType === Node.TEXT_NODE && !(current.textContent || "").trim()) {
        current = previous ? current.previousSibling : current.nextSibling;
    }
    return current instanceof HTMLElement && (current.dataset.refLabel || current.dataset.skillId) ? current : null;
}

function textBeforeCaret() {
    const selection = window.getSelection();
    if (!selection?.rangeCount) return "";
    const range = selection.getRangeAt(0).cloneRange();
    const editor = closestPromptEditor(range.startContainer);
    if (!editor) return "";
    range.setStart(editor, 0);
    return range.toString();
}

function getCaretRect(): DOMRect | null {
    const selection = window.getSelection();
    if (!selection?.rangeCount) return null;
    const range = selection.getRangeAt(0).cloneRange();
    range.collapse(true);
    const rect = range.getBoundingClientRect();
    if (rect.width || rect.height || rect.left || rect.top) return rect;
    const editor = closestPromptEditor(range.startContainer);
    return editor?.getBoundingClientRect() || null;
}

function closestPromptEditor(node: Node) {
    const element = node instanceof Element ? node : node.parentElement;
    return element?.closest("[contenteditable='true']") || null;
}

function parsePromptTokens(value: string, labels: string[]): PromptToken[] {
    if (!labels.length) return value ? [{ type: "text", value }] : [];
    const pattern = new RegExp(`@?(${labels.map(escapeRegExp).join("|")})(?!\\d)`, "g");
    const tokens: PromptToken[] = [];
    let lastIndex = 0;
    for (const match of value.matchAll(pattern)) {
        if (match.index === undefined) continue;
        if (match.index > lastIndex) {
            tokens.push({
                type: "text",
                value: value.slice(lastIndex, match.index),
            });
        }
        tokens.push({
            type: "reference",
            label: match[0],
        });
        lastIndex = match.index + match[0].length;
    }
    if (lastIndex < value.length) {
        tokens.push({
            type: "text",
            value: value.slice(lastIndex),
        });
    }
    return tokens;
}

function escapeRegExp(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function clamp(value: number, min: number, max: number) {
    if (max < min) return min;
    return Math.min(Math.max(value, min), max);
}
