"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { FileUp, Pencil, Search, Sparkles, Trash2, Wrench } from "lucide-react";
import { App, Button, Empty, Form, Input, Modal, Popover, Spin } from "antd";

import { AgentSkillCover, AgentSkillCoverEditor } from "@/components/agent-skill-cover";
import { canvasThemes } from "@/lib/canvas-theme";
import { AGENT_SKILL_CONTENT_MAX_LENGTH, type AgentSkill } from "@/services/api/agent-skills";
import { useAgentSkillStore } from "@/stores/use-agent-skill-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasNodeType, type CanvasAction, type CanvasAgentSkillSelection, type CanvasNodeData } from "../types";
import { actionsToRecords } from "../utils/canvas-action-log";

type CanvasAgentSkillPopoverProps = {
    selectedSkills?: CanvasAgentSkillSelection[];
    canvasNodes?: CanvasNodeData[];
    actionLog?: CanvasAction[];
    onSelect: (skill: CanvasAgentSkillSelection) => void;
    onDeleteSelected: (id: string, source: CanvasAgentSkillSelection["source"]) => void;
};

const CANVAS_RECORD_TYPE_LABELS: Record<string, string> = {
    image: "图片",
    panorama: "全景图",
    text: "文本",
    config: "生成配置",
    video: "视频",
    audio: "音频",
    director: "导演台",
    group: "分组",
};

const CANVAS_RECORD_LIMIT = 30;
const CANVAS_RECORD_TEXT_MAX = 300;

/** 把画布节点压成「类型｜标题｜提示词」的短记录，交给 AI 归纳成 Skill。 */
export function buildCanvasSkillRecords(nodes?: CanvasNodeData[]) {
    if (!nodes?.length) return [];
    const records: string[] = [];
    for (const node of nodes) {
        const prompt = (node.metadata?.prompt || "").trim();
        const content = node.type === CanvasNodeType.Text ? (node.metadata?.content || "").trim() : "";
        const text = prompt || content;
        if (!text) continue;
        const label = CANVAS_RECORD_TYPE_LABELS[node.type] || node.type;
        const title = (node.title || "").trim();
        const trimmed = text.length > CANVAS_RECORD_TEXT_MAX ? `${text.slice(0, CANVAS_RECORD_TEXT_MAX)}…` : text;
        records.push([label, title, trimmed].filter(Boolean).join("｜"));
        if (records.length >= CANVAS_RECORD_LIMIT) break;
    }
    return records;
}

export function CanvasAgentSkillPopover({ selectedSkills, canvasNodes, actionLog, onSelect, onDeleteSelected }: CanvasAgentSkillPopoverProps) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const token = useUserStore((state) => state.token);
    const systemSkills = useAgentSkillStore((state) => state.systemSkills);
    const userSkills = useAgentSkillStore((state) => state.userSkills);
    const isLoading = useAgentSkillStore((state) => state.isLoading);
    const loadSkills = useAgentSkillStore((state) => state.loadSkills);
    const importSkill = useAgentSkillStore((state) => state.importSkill);
    const draftSkill = useAgentSkillStore((state) => state.draftSkill);
    const createSkill = useAgentSkillStore((state) => state.createSkill);
    const updateSkill = useAgentSkillStore((state) => state.updateSkill);
    const deleteSkill = useAgentSkillStore((state) => state.deleteSkill);
    const { message, modal } = App.useApp();
    const [form] = Form.useForm<Pick<AgentSkill, "name" | "description" | "coverUrl" | "coverStorageKey" | "content">>();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [open, setOpen] = useState(false);
    const [tab, setTab] = useState<"system" | "user">("system");
    const [query, setQuery] = useState("");
    const [editingSkill, setEditingSkill] = useState<AgentSkill | null>(null);
    const [editorOpen, setEditorOpen] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [aiOpen, setAiOpen] = useState(false);
    const [aiPrompt, setAiPrompt] = useState("");
    const [aiLoading, setAiLoading] = useState(false);
    const [selectedActionIds, setSelectedActionIds] = useState<string[]>([]);

    const logEntries = useMemo(() => [...(actionLog || [])].reverse(), [actionLog]);
    const defaultActionIds = useMemo(() => logEntries.filter((item) => item.actor === "agent" && item.status === "success").slice(0, 30).map((item) => item.id), [logEntries]);

    const openAi = () => {
        setSelectedActionIds(defaultActionIds);
        setAiOpen(true);
    };

    useEffect(() => {
        if (open) void loadSkills().catch((error) => message.error(error instanceof Error ? error.message : "Skill 加载失败"));
    }, [loadSkills, message, open, token]);

    const skills = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        return (tab === "system" ? systemSkills : userSkills).filter((skill) => !keyword || `${skill.name} ${skill.description}`.toLowerCase().includes(keyword));
    }, [query, systemSkills, tab, userSkills]);

    const canvasRecordCount = useMemo(() => buildCanvasSkillRecords(canvasNodes).length, [canvasNodes]);

    const selectSkill = (skill: AgentSkill) => {
        onSelect({ id: skill.id, name: skill.name, source: skill.source });
        setOpen(false);
    };

    const removeSkill = (skill: AgentSkill) => {
        modal.confirm({
            title: `删除「${skill.name}」？`,
            content: "删除后无法恢复，已发送的历史消息不会被删除。",
            okText: "删除",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: async () => {
                await deleteSkill(skill.id);
                if (selectedSkills?.some((selected) => selected.id === skill.id && selected.source === skill.source)) onDeleteSelected(skill.id, skill.source);
                message.success("Skill 已删除");
            },
        });
    };

    const editSkill = (skill: AgentSkill) => {
        form.setFieldsValue({ name: skill.name, description: skill.description, coverUrl: skill.coverUrl, coverStorageKey: skill.coverStorageKey, content: skill.content });
        setEditingSkill(skill);
        setEditorOpen(true);
        setOpen(false);
    };

    const openCreateSkill = (draft?: { name: string; content: string }) => {
        form.resetFields();
        if (draft) form.setFieldsValue({ name: draft.name, content: draft.content });
        setEditingSkill(null);
        setEditorOpen(true);
        setOpen(false);
    };

    const generateSkill = async () => {
        const prompt = aiPrompt.trim();
        const selected = logEntries.filter((item) => selectedActionIds.includes(item.id));
        const records = logEntries.length ? actionsToRecords(selected) : buildCanvasSkillRecords(canvasNodes);
        if (!prompt) return message.warning("请填一句意图：这个 Skill 想达成什么");
        setAiLoading(true);
        try {
            const draft = await draftSkill(prompt, records);
            setAiOpen(false);
            setAiPrompt("");
            openCreateSkill({ name: draft.name, content: draft.content });
            message.success(`已生成 Skill 草稿（${draft.model}），确认后保存`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "Skill 生成失败");
        } finally {
            setAiLoading(false);
        }
    };

    const saveEditingSkill = async () => {
        setIsSaving(true);
        try {
            const values = await form.validateFields();
            const saved = editingSkill
                ? await updateSkill(editingSkill.id, values)
                : await createSkill({
                    name: values.name,
                    content: values.content,
                    description: values.description,
                    coverUrl: values.coverUrl,
                    coverStorageKey: values.coverStorageKey,
                });
            if (selectedSkills?.some((selected) => selected.id === saved.id && selected.source === saved.source)) onSelect({ id: saved.id, name: saved.name, source: saved.source });
            setEditorOpen(false);
            setEditingSkill(null);
            message.success(editingSkill ? "Skill 已保存" : "Skill 已创建");
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        } finally {
            setIsSaving(false);
        }
    };

    const content = (
        <div className="w-[420px] max-w-[calc(100vw-24px)]" onPointerDown={(event) => event.stopPropagation()}>
            <div className="relative mb-3">
                <div className="text-sm font-semibold">Skill</div>
                {tab === "user" ? (
                    <div className="absolute right-0 top-1/2 flex -translate-y-1/2 items-center gap-1">
                        <Button size="small" icon={<Sparkles className="size-3.5" />} onClick={openAi}>AI 生成</Button>
                        <Button size="small" icon={<FileUp className="size-3.5" />} onClick={() => fileInputRef.current?.click()}>导入</Button>
                    </div>
                ) : null}
            </div>
            <div className="mb-3 flex items-center gap-2">
                <div className="flex shrink-0 rounded-lg p-0.5" style={{ background: theme.node.fill }}>
                    <button type="button" className="rounded-md px-3 py-1.5 text-xs" style={tab === "system" ? { background: theme.toolbar.activeBg, color: theme.toolbar.activeText } : { color: theme.node.muted }} onClick={() => setTab("system")}>通用</button>
                    <button type="button" className="rounded-md px-3 py-1.5 text-xs" style={tab === "user" ? { background: theme.toolbar.activeBg, color: theme.toolbar.activeText } : { color: theme.node.muted }} onClick={() => setTab("user")}>我的</button>
                </div>
                <Input allowClear size="small" prefix={<Search className="size-3.5 opacity-55" />} placeholder="搜索 Skill" value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>
            <div className="thin-scrollbar h-[260px] overflow-y-auto">
                <Spin spinning={isLoading}>
                    {skills.length ? skills.map((skill) => (
                        <div
                            key={skill.id}
                            className="group flex items-center gap-2 rounded-xl px-2 py-2 transition hover:bg-[var(--skill-hover-bg)]"
                            style={{ "--skill-hover-bg": theme.toolbar.itemHover } as CSSProperties}
                        >
                            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => selectSkill(skill)}>
                                <AgentSkillCover name={skill.name} coverUrl={skill.coverUrl} coverStorageKey={skill.coverStorageKey} borderColor={theme.node.stroke} background={theme.node.fill} />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-medium">{skill.name}</span>
                                    <span className="block truncate text-xs opacity-55">{skill.description || "自定义创作工作流"}</span>
                                </span>
                            </button>
                            {tab === "user" ? (
                                <span className="flex shrink-0 opacity-0 transition group-hover:opacity-100">
                                    <Button type="text" shape="circle" size="small" icon={<Pencil className="size-3.5" />} aria-label={`编辑 ${skill.name}`} onClick={() => editSkill(skill)} />
                                    <Button type="text" shape="circle" size="small" icon={<Trash2 className="size-3.5" />} aria-label={`删除 ${skill.name}`} onClick={() => removeSkill(skill)} />
                                </span>
                            ) : null}
                        </div>
                    )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={tab === "system" ? "暂无通用 Skill" : "导入 Markdown、文本或 Skill 压缩包创建"} />}
                </Spin>
            </div>
            <input
                ref={fileInputRef}
                type="file"
                accept=".md,.markdown,.txt,.zip,text/markdown,text/plain,application/zip"
                hidden
                onChange={async (event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    try {
                        const { skill, reused } = await importSkill(file);
                        onSelect({ id: skill.id, name: skill.name, source: skill.source });
                        message.success(reused ? "内容相同，已复用已有 Skill" : "Skill 已导入");
                        setOpen(false);
                    } catch (error) {
                        message.error(error instanceof Error ? error.message : "Skill 导入失败");
                    }
                }}
            />
        </div>
    );

    return (
        <>
            <Popover
                trigger="click"
                placement="topLeft"
                open={open}
                onOpenChange={setOpen}
                content={content}
                styles={{ container: { padding: 14, background: theme.toolbar.panel, color: theme.node.text, border: `1px solid ${theme.node.stroke}`, borderRadius: 16 } }}
            >
                <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={{ color: theme.node.text }} icon={<Wrench className="size-4" />} title="Skill" aria-label="Skill" />
            </Popover>
            <Modal title={editingSkill ? "编辑 Skill" : "新建 Skill"} open={editorOpen} width={920} footer={null} destroyOnHidden onCancel={() => { setEditorOpen(false); setEditingSkill(null); }}>
                <Form form={form} layout="vertical" requiredMark={false}>
                    <CanvasSkillFields><Button type="primary" loading={isSaving} onClick={() => void saveEditingSkill()}>保存</Button></CanvasSkillFields>
                </Form>
            </Modal>
            <Modal
                title="AI 生成 Skill"
                open={aiOpen}
                width={560}
                okText="生成"
                cancelText="取消"
                confirmLoading={aiLoading}
                onOk={() => void generateSkill()}
                onCancel={() => setAiOpen(false)}
                destroyOnHidden
            >
                <p className="mb-2 text-xs opacity-60">填一句意图，AI 会结合勾选的操作生成一份可编辑的 SKILL.md 草稿。</p>
                {logEntries.length ? (
                    <div className="thin-scrollbar mb-3 max-h-40 overflow-y-auto rounded-lg border px-2 py-1" style={{ borderColor: theme.node.stroke }}>
                        {logEntries.map((item) => (
                            <label key={item.id} className="flex cursor-pointer items-center gap-2 py-1 text-xs">
                                <input type="checkbox" checked={selectedActionIds.includes(item.id)} onChange={(event) => setSelectedActionIds((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} />
                                <span className="opacity-55">{item.actor === "agent" ? "助手" : "手动"}</span>
                                <span className="min-w-0 flex-1 truncate">{item.summary}</span>
                            </label>
                        ))}
                    </div>
                ) : <p className="mb-2 text-xs opacity-60">{canvasRecordCount ? `当前画布有 ${canvasRecordCount} 条节点记录，会一起交给 AI 归纳。` : "暂无操作记录，将只按你的描述生成。"}</p>}
                <Input.TextArea
                    value={aiPrompt}
                    onChange={(event) => setAiPrompt(event.target.value)}
                    rows={4}
                    maxLength={2000}
                    showCount
                    placeholder="为什么这么做、想达成什么？例如：把商品图做成电商主图，先抠图换背景再补光调色，输出 1:1 和 3:4 两个尺寸"
                />
            </Modal>
        </>
    );
}

export function CanvasSkillFields({ children }: { children?: ReactNode }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const form = Form.useFormInstance();
    const coverUrl = Form.useWatch("coverUrl", form);
    const coverStorageKey = Form.useWatch("coverStorageKey", form);
    const name = Form.useWatch("name", form);
    return (
        <div className="grid gap-5 md:grid-cols-[300px_minmax(0,1fr)]">
            <Form.Item name="coverUrl" hidden><Input /></Form.Item>
            <Form.Item name="coverStorageKey" hidden><Input /></Form.Item>
            <div>
                <Form.Item name="name" label="名称" rules={[{ required: true, whitespace: true, message: "请输入 Skill 名称" }]}><Input /></Form.Item>
                <Form.Item name="description" label="描述"><Input.TextArea rows={3} /></Form.Item>
                <Form.Item label="封面图片">
                    <AgentSkillCoverEditor name={name || "Skill"} coverUrl={coverUrl} coverStorageKey={coverStorageKey} borderColor={theme.node.stroke} background={theme.node.fill} onChange={(value) => form.setFieldsValue(value)} />
                </Form.Item>
                <div className="flex justify-end">{children}</div>
            </div>
            <Form.Item name="content" label="Skill 内容" style={{ marginBottom: 16 }} rules={[{ required: true, whitespace: true, message: "请输入 Skill 内容" }]}>
                <Input.TextArea count={{ max: AGENT_SKILL_CONTENT_MAX_LENGTH, strategy: (value) => Array.from(value).length, show: ({ count, maxLength }) => `${count} / ${maxLength}`, exceedFormatter: (value, { max }) => Array.from(value).slice(0, max).join("") }} style={{ height: "min(480px, calc(100vh - 250px))", resize: "none" }} />
            </Form.Item>
        </div>
    );
}
