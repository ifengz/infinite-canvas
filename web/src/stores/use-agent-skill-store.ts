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
    importSkill: (file: File) => Promise<{ skill: AgentSkill; reused: boolean }>;
    draftSkill: (prompt: string, records?: string[]) => Promise<AgentSkillDraft>;
    createSkill: (draft: AgentSkillCreateInput) => Promise<AgentSkill>;
    updateSkill: (id: string, patch: Pick<AgentSkill, "name" | "description" | "coverUrl" | "coverStorageKey" | "content">) => Promise<AgentSkill>;
    deleteSkill: (id: string) => Promise<void>;
};

const localSkillStore = localforage.createInstance({ name: "infinite-canvas", storeName: "agent_skills" });
const localSkillKey = "items";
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
            set({ systemSkills, userSkills });
        }).finally(() => {
            loadSkillsPromise = null;
            set({ isLoading: false });
        });
        return loadSkillsPromise;
    },
    importSkill: async (file) => {
        const token = useUserStore.getState().token;
        const parsed = await readSkillFile(file);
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
                return { skill: item, reused: true };
            }
            checkUser();
            const now = new Date().toISOString();
            const skill = token
                ? await saveUserAgentSkill(token, parsed)
                : { ...parsed, id: `local-skill-${nanoid()}`, ownerUserId: "", source: "user" as const, description: "", coverUrl: "", coverStorageKey: "", hasFiles: parsed.files.length > 0, enabled: true, sort: 0, createdAt: now, updatedAt: now };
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
        const skill = token
            ? await saveUserAgentSkill(token, next)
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
    const name = (folderName || heading?.replace(/^#\s*/, "").trim() || file.name.replace(/\.zip$/i, "")).trim() || "未命名 Skill";
    return { name, content, files };
}
