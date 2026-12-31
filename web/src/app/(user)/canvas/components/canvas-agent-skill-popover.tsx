"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
    Box, Captions, Clapperboard, FileUp, Film, Gamepad2, GalleryVerticalEnd, ImagePlus, Images,
    type LucideIcon, Pencil, ScanEye, Scissors, Search, Shapes, ShoppingBag, Sparkles, Trash2, Video, Wrench,
} from "lucide-react";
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

const skillTabs = ["常用", "视频创作", "我的"] as const;
type SkillTab = typeof skillTabs[number];

// 系统预设在不同环境的 ID 不同。展示文案按预设名匹配，执行时仍按 ID 和来源读取原指令。
const skillPresets = new Map<string, { title: string; description: string; icon: LucideIcon; video?: boolean }>([
    ["电商主图策划", { title: "电商主图策划", description: "规划白底主图、场景图和细节图，附拍摄提示词", icon: ShoppingBag }],
    ["电商详情页策划", { title: "电商详情页策划", description: "按买家关心的问题写分屏文案和配图建议", icon: GalleryVerticalEnd }],
    ["图片提示词反推", { title: "图片提示词反推", description: "分析参考图的构图与光线，提取中英文提示词", icon: ScanEye }],
    ["电商场景技能", { title: "电商场景生成", description: "生成商品背景图，在指定位置留出展示空间", icon: ImagePlus }],
    ["提取场景技能", { title: "场景复刻与换风格", description: "保留原图机位和构图，替换材质、配色与陈设", icon: Images }],
    ["图标设计技能", { title: "图标设计", description: "生成单个图标或风格统一的图标套组", icon: Shapes }],
    ["H3视频提示词技能", { title: "视频提示词与分镜", description: "根据创意或画布素材编写分镜和运镜提示词", icon: Clapperboard }],
    ["H3 3D动画短片生成器", { title: "3D 动画分镜", description: "把故事拆成角色设定、场景和逐镜头脚本", icon: Box, video: true }],
    ["H3 品牌宣传视频生成器", { title: "品牌宣传片策划", description: "根据品牌素材规划宣传重点、镜头和时间分配", icon: Film, video: true }],
    ["H3 合作游戏开场动画生成器", { title: "双人游戏开场设计", description: "设计角色和菜单布局，生成开场首帧图", icon: Gamepad2, video: true }],
    ["H3 音乐视频字幕生成器", { title: "音乐视频字幕设计", description: "为歌词或文案编排字幕时间轴和画面提示词", icon: Captions, video: true }],
    ["H3 剪纸定格动画", { title: "剪纸定格动画设计", description: "编写纸片动作脚本，生成定格动画首帧图", icon: Scissors, video: true }],
    ["H3 极简产品广告生成器", { title: "极简产品广告策划", description: "从产品图提炼卖点，编写英文广告运镜提示词", icon: Video, video: true }],
    ["Amazon 主图视频", { title: "Amazon 主图视频", description: "先定产品首帧，再拆卖点镜头批量出片", icon: ShoppingBag, video: true }],
    ["独立站产品短片", { title: "独立站产品短片", description: "前 3 秒钩子、卖点特写与多画幅图生视频", icon: Video, video: true }],
    ["H3 官方默认 Skill", { title: "H3 模式提示词", description: "按文生视频、图生视频等模式编写结构化提示词", icon: Wrench, video: true }],
]);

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
    const [tab, setTab] = useState<SkillTab>("常用");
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

    const keyword = query.trim().toLowerCase();
    const skills = useMemo(() => {
        return [...systemSkills, ...userSkills].map((skill) => {
            const preset = skill.source === "system" ? skillPresets.get(skill.name) : undefined;
            const category = skill.source === "user" ? "我的" : preset?.video ? "视频创作" : "常用";
            const title = preset?.video ? preset.title : skill.name;
            const description = preset?.description || skill.description || "自定义创作工作流";
            return { skill, category, title, description, alias: preset?.title, Icon: preset?.icon };
        }).filter(({ skill, category, alias, description }) => {
            if (!keyword) return category === tab;
            return [alias, description, skill.name, skill.description].some((text) => text?.toLowerCase().includes(keyword));
        });
    }, [keyword, systemSkills, tab, userSkills]);

    const canvasRecordCount = useMemo(() => buildCanvasSkillRecords(canvasNodes).length, [canvasNodes]);

    const selectSkill = (skill: AgentSkill, title: string) => {
        const hasPersonalCopy = skill.source === "system" && userSkills.some((item) => item.name === title);
        onSelect({ id: skill.id, name: hasPersonalCopy ? `${title}（通用）` : title, source: skill.source });
        setQuery("");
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
                {tab === "我的" && !keyword ? (
                    <div className="absolute right-0 top-1/2 flex -translate-y-1/2 items-center gap-1">
                        <Button size="small" icon={<Sparkles className="size-3.5" />} onClick={openAi}>AI 生成</Button>
                        <Button size="small" icon={<FileUp className="size-3.5" />} onClick={() => fileInputRef.current?.click()}>导入</Button>
                    </div>
                ) : null}
            </div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
                <div className="flex shrink-0 rounded-lg p-0.5" style={{ background: theme.node.fill }}>
                    {skillTabs.map((name) => (
                        <button
                            key={name}
                            type="button"
                            aria-pressed={!keyword && tab === name}
                            className="rounded-md px-3 py-1.5 text-xs"
                            style={!keyword && tab === name ? { background: theme.node.panel, color: theme.node.text } : { color: theme.node.muted }}
                            onClick={() => { setTab(name); setQuery(""); }}
                        >
                            {name}
                        </button>
                    ))}
                </div>
                <Input allowClear size="small" className="flex-1 basis-36" prefix={<Search className="size-3.5 opacity-55" />} placeholder="搜索全部 Skill" value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>
            <div key={tab} className="thin-scrollbar h-[min(364px,55dvh)] overflow-y-auto">
                <Spin spinning={isLoading}>
                    {skills.length ? skills.map(({ skill, title, description, category, Icon }) => (
                        <div
                            key={skill.id}
                            className="group flex items-center gap-2 rounded-xl px-2 py-2 transition hover:bg-[var(--skill-hover-bg)]"
                            style={{ "--skill-hover-bg": theme.toolbar.itemHover } as CSSProperties}
                        >
                            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => selectSkill(skill, title)}>
                                {Icon && !skill.coverUrl && !skill.coverStorageKey ? (
                                    <span className="grid size-8 shrink-0 place-items-center rounded-lg" style={{ background: theme.node.fill }}>
                                        <Icon aria-hidden className="size-4" />
                                    </span>
                                ) : (
                                    <AgentSkillCover name={title} coverUrl={skill.coverUrl} coverStorageKey={skill.coverStorageKey} borderColor={theme.node.stroke} background={theme.node.fill} />
                                )}
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-medium">{title}</span>
                                    <span className="block truncate text-xs" style={{ color: theme.node.muted }} title={description}>{description}</span>
                                </span>
                                {keyword && <span className="shrink-0 text-xs" style={{ color: theme.node.muted }}>{category}</span>}
                            </button>
                            {skill.source === "user" ? (
                                <span className="flex shrink-0 transition pointer-fine:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                                    <Button type="text" shape="circle" size="small" icon={<Pencil className="size-3.5" />} aria-label={`编辑 ${skill.name}`} onClick={() => editSkill(skill)} />
                                    <Button type="text" shape="circle" size="small" icon={<Trash2 className="size-3.5" />} aria-label={`删除 ${skill.name}`} onClick={() => removeSkill(skill)} />
                                </span>
                            ) : null}
                        </div>
                    )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={keyword ? "没有匹配的 Skill" : tab === "我的" ? "导入 Markdown、文本或 Skill 压缩包创建" : "暂无可用 Skill"} />}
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
                placement="top"
                arrow={false}
                open={open}
                onOpenChange={setOpen}
                content={content}
                styles={{
                    root: { paddingBlock: 10 },
                    container: { padding: 14, background: theme.node.panel, color: theme.node.text, border: `1px solid ${theme.node.stroke}`, borderRadius: 16 },
                }}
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
