"use client";

import localforage from "localforage";
import { nanoid } from "nanoid";
import { strFromU8, unzipSync } from "fflate";
import { create } from "zustand";

import { AGENT_SKILL_CONTENT_MAX_LENGTH, deleteUserAgentSkill, draftUserAgentSkill, fetchSystemAgentSkills, fetchUserAgentSkillFiles, fetchUserAgentSkills, saveUserAgentSkill, type AgentSkill, type AgentSkillDraft, type AgentSkillFile } from "@/services/api/agent-skills";
import { deleteStoredImages } from "@/services/image-storage";
import { useUserStore } from "@/stores/use-user-store";

export type AgentSkillCreateInput = {
    name: string;
    content: string;
    description?: string;
    coverUrl?: string;
    coverStorageKey?: string;
};

type AgentSkillStore = {
    systemSkills: AgentSkill[];
    userSkills: AgentSkill[];
    isLoading: boolean;
    loadSkills: () => Promise<void>;
    importSkill: (file: File | AgentSkillCreateInput) => Promise<{ skill: AgentSkill; reused: boolean }>;
    draftSkill: (prompt: string, records?: string[]) => Promise<AgentSkillDraft>;
    createSkill: (draft: AgentSkillCreateInput) => Promise<AgentSkill>;
    updateSkill: (id: string, patch: Pick<AgentSkill, "name" | "description" | "coverUrl" | "coverStorageKey" | "content">) => Promise<AgentSkill>;
    deleteSkill: (id: string) => Promise<void>;
};

const localSkillStore = localforage.createInstance({ name: "infinite-canvas", storeName: "agent_skills" });
const localSkillKey = "items";
export const visualSkills: AgentSkill[] = [
    {
        id: "canvas-product-hero",
        name: "电商主图策划",
        description: "商品白底主图、场景副图与拍摄提示词",
        content: `根据商品参考图和已确认的资料，规划一张主图和两张用途不同的副图。先列出必须保持的外形、比例、配色、标识与实际销售件数。缺少关键信息时只问影响画面的必要问题，不猜规格。
主图优先完整展示商品，默认纯白背景、自然接触阴影，不添加文字、装饰或非随附配件。副图分别表现使用场景和一个有依据的细节。平台规则未提供时不要承诺合规。
逐张给出目的、比例、机位、构图、光线、可直接使用的生图提示词和应避免的变化。最后列出与原图逐项比对的检查清单。只输出方案，未经确认不出图。`,
    },
    {
        id: "canvas-product-detail",
        name: "电商详情页策划",
        description: "从购买疑问到分屏文案、配图和留白",
        content: `根据产品资料、目标受众和销售地区，先整理买家最关心的三个问题，区分已证实卖点与待确认项。不要虚构参数、认证、功效、评价或竞品结论。
按首屏价值、使用情境、细节证据、规格与包装、购买答疑规划详情页。合并没有独立信息的屏幕，每屏只解决一个问题。
每屏给出短标题、一句正文、依据、画面主体、构图留白和独立可用的无字配图提示词。各屏保持同一款式、色彩和光向，文字单独交付方便排版。仅提供策划稿，不自动生成图片。`,
    },
    {
        id: "canvas-visual-prompt",
        name: "图片提示词反推",
        description: "从参考图拆解构图、光线、质感和风格",
        content: `请根据实际可见的参考图反推可编辑的生图提示词。看不到图片时请先索取图片，不要凭文件名或网址猜测。
按主体与位置、前中后景、视角与景别、主光方向与软硬、材质、配色、风格分项描述。区分可观察事实和推测，不虚构镜头参数、品牌和看不清的文字。
输出一段完整的中文提示词、一段等义英文提示词，并列出必须保留的特征和可替换的变量。说明这是一种近似重建，不声称获得了原始提示词，不执行生图。`,
    },
].map((skill, sort) => ({ ...skill, sort, source: "system", enabled: true, ownerUserId: "", coverUrl: "", coverStorageKey: "", createdAt: "", updatedAt: "" }));

let loadedSkillsKey = "";
let loadSkillsPromise: Promise<void> | null = null;

export function invalidateAgentSkillCache() {
    loadedSkillsKey = "";
}

export const useAgentSkillStore = create<AgentSkillStore>((set, get) => ({
    systemSkills: [],
    userSkills: [],
    isLoading: false,
    loadSkills: async () => {
        const token = useUserStore.getState().token;
        const key = token || "local";
        if (loadedSkillsKey === key) return;
        if (loadSkillsPromise) await loadSkillsPromise;
        if (loadedSkillsKey === key) return;
        set({ isLoading: true });
        loadSkillsPromise = Promise.all([
            fetchSystemAgentSkills(),
            token ? fetchUserAgentSkills(token) : loadLocalAgentSkills(),
        ]).then(([systemSkills, userSkills]) => {
            loadedSkillsKey = key;
            const bundled = visualSkills.filter((item) => !systemSkills.some((skill) => skill.id === item.id || skill.name === item.name));
            set({ systemSkills: [...bundled, ...systemSkills], userSkills });
        }).finally(() => {
            loadSkillsPromise = null;
            set({ isLoading: false });
        });
        return loadSkillsPromise;
    },
    importSkill: async (file) => {
        const token = useUserStore.getState().token;
        const parsed = file instanceof File ? await readSkillFile(file) : { ...file, name: file.name.trim(), content: file.content.trim(), files: [] };
        if (!parsed.name) throw new Error("请输入 Skill 名称");
        if (!parsed.content) throw new Error("Skill 内容不能为空");
        if (Array.from(parsed.content).length > AGENT_SKILL_CONTENT_MAX_LENGTH) throw new Error("Skill 内容不能超过 20000 字");
        const checkUser = () => {
            if (token !== useUserStore.getState().token) throw new Error("登录状态已变化，请重新导入");
        };
        const save = async () => {
            await get().loadSkills();
            checkUser();
            const items = token ? await fetchUserAgentSkills(token) : await loadLocalAgentSkills();
            for (const item of items) {
                if (item.name !== parsed.name || item.content !== parsed.content) continue;
                const files = token ? await fetchUserAgentSkillFiles(token, item.id) : item.files || [];
                if (files.length !== parsed.files.length) continue;
                const contents = new Map(files.filter((entry) => entry.kind === "file").map((entry) => [entry.path, entry.content]));
                if (!parsed.files.every((entry) => contents.get(entry.path) === entry.content)) continue;
                checkUser();
                set({ userSkills: items });
                if (!(file instanceof File)) {
                    const description = file.description?.trim() || item.description;
                    const hasCover = file.coverUrl?.trim() || file.coverStorageKey?.trim();
                    const coverUrl = hasCover ? file.coverUrl?.trim() || "" : item.coverUrl;
                    const coverStorageKey = hasCover ? file.coverStorageKey?.trim() || "" : item.coverStorageKey;
                    if (description !== item.description || coverUrl !== item.coverUrl || coverStorageKey !== item.coverStorageKey) {
                        const skill = await get().updateSkill(item.id, { name: item.name, content: item.content, description, coverUrl, coverStorageKey });
                        checkUser();
                        return { skill, reused: false };
                    }
                }
                return { skill: item, reused: true };
            }
            checkUser();
            const now = new Date().toISOString();
            const skill = token
                ? await saveUserAgentSkill(token, parsed)
                : { description: "", coverUrl: "", coverStorageKey: "", ...parsed, id: `local-skill-${nanoid()}`, ownerUserId: "", source: "user" as const, hasFiles: parsed.files.length > 0, enabled: true, sort: 0, createdAt: now, updatedAt: now };
            const userSkills = [skill, ...items];
            if (!token) await localSkillStore.setItem(localSkillKey, userSkills);
            checkUser();
            set({ userSkills });
            return { skill, reused: false };
        };
        return navigator.locks ? navigator.locks.request("canvas-skill-import", save) : save();
    },
    draftSkill: async (prompt, records) => {
        const token = useUserStore.getState().token;
        if (!token) throw new Error("请先登录后再使用 AI 生成 Skill");
        return draftUserAgentSkill(token, { prompt, records });
    },
    createSkill: async (draft) => {
        const token = useUserStore.getState().token;
        const now = new Date().toISOString();
        const input = { name: draft.name, content: draft.content, description: draft.description || "", coverUrl: draft.coverUrl || "", coverStorageKey: draft.coverStorageKey || "" };
        const skill = token
            ? await saveUserAgentSkill(token, input)
            : { id: `local-skill-${nanoid()}`, ownerUserId: "", source: "user" as const, ...input, enabled: true, sort: 0, createdAt: now, updatedAt: now };
        const userSkills = [skill, ...get().userSkills.filter((item) => item.id !== skill.id)];
        if (!token) await localSkillStore.setItem(localSkillKey, userSkills);
        set({ userSkills });
        return skill;
    },
    updateSkill: async (id, patch) => {
        const existing = get().userSkills.find((item) => item.id === id);
        if (!existing) throw new Error("Skill 不存在");
        const name = patch.name.trim();
        const content = patch.content.trim();
        if (!name) throw new Error("请输入 Skill 名称");
        if (!content) throw new Error("请输入 Skill 内容");
        if (Array.from(content).length > AGENT_SKILL_CONTENT_MAX_LENGTH) throw new Error("Skill 内容不能超过 20000 字");
        const token = useUserStore.getState().token;
        const next = { ...existing, ...patch, name, description: patch.description.trim(), coverUrl: patch.coverUrl.trim(), coverStorageKey: patch.coverStorageKey.trim(), content };
        // 仅编辑正文和展示信息时，保存接口保留原附件，但返回值未查询附件标志。
        const skill = token
            ? { ...await saveUserAgentSkill(token, next), hasFiles: existing.hasFiles }
            : { ...next, updatedAt: new Date().toISOString() };
        const userSkills = get().userSkills.map((item) => item.id === id ? skill : item);
        if (!token) await localSkillStore.setItem(localSkillKey, userSkills);
        set({ userSkills });
        if (existing.coverStorageKey && existing.coverStorageKey !== skill.coverStorageKey) await deleteStoredImages([existing.coverStorageKey]).catch(() => undefined);
        return skill;
    },
    deleteSkill: async (id) => {
        const token = useUserStore.getState().token;
        if (token) await deleteUserAgentSkill(token, id);
        const coverStorageKey = get().userSkills.find((item) => item.id === id)?.coverStorageKey;
        const userSkills = get().userSkills.filter((item) => item.id !== id);
        if (!token) await localSkillStore.setItem(localSkillKey, userSkills);
        set({ userSkills });
        if (coverStorageKey) await deleteStoredImages([coverStorageKey]).catch(() => undefined);
    },
}));

export async function loadLocalAgentSkills() {
    const items = await localSkillStore.getItem<AgentSkill[]>(localSkillKey);
    return Array.isArray(items) ? items : [];
}

type ParsedSkillFile = { name: string; content: string; files: AgentSkillFile[] };

async function readSkillFile(file: File): Promise<ParsedSkillFile> {
    if (/\.zip$/i.test(file.name)) return readSkillZip(file);
    const content = (await file.text()).trim();
    const name = file.name.replace(/\.(?:md|markdown|txt)$/i, "").trim() || "未命名 Skill";
    return { name, content, files: [] };
}

async function readSkillZip(file: File): Promise<ParsedSkillFile> {
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
    const paths = Object.keys(entries).filter((item) => !item.endsWith("/") && !item.includes("__MACOSX/") && !(item.split("/").pop() || "").startsWith("."));
    const skillPath = paths.find((item) => item.toLowerCase().endsWith("skill.md"));
    if (!skillPath) throw new Error("压缩包内没有找到 SKILL.md");
    const root = skillPath.slice(0, skillPath.length - "skill.md".length);
    const content = strFromU8(entries[skillPath]).trim();
    const files: AgentSkillFile[] = [];
    for (const item of paths) {
        if (item === skillPath || !item.startsWith(root)) continue;
        const relative = item.slice(root.length);
        if (!relative || relative.toLowerCase() === "skill.md" || !/\.(?:md|markdown|txt)$/i.test(relative)) continue;
        files.push({ path: relative, kind: "file", content: strFromU8(entries[item]).trim(), sort: files.length });
    }
    const folderName = (root.replace(/\/$/, "").split("/").pop() || "").trim();
    const heading = content.split("\n").map((line) => line.trim()).find((line) => line.startsWith("# "));
    const frontmatter = content.match(/^---\s*\n([\s\S]*?)\n---/);
    const metaName = frontmatter?.[1].match(/^name:\s*(.+)$/m)?.[1]?.trim();
    const name = (metaName || heading?.replace(/^#\s*/, "").trim() || folderName || file.name.replace(/\.zip$/i, "")).trim() || "未命名 Skill";
    return { name, content, files };
}
