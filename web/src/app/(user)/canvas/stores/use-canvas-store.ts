import { create } from "zustand";
import localforage from "localforage";
import { nanoid } from "nanoid";
import { deleteImagePreviews } from "@/services/image-storage";
import { listCanvasProjectIds, listCanvasProjects, saveCanvasProject } from "@/services/api/canvas-tasks";
import { fetchUserConfig } from "@/services/api/user-config";
import { useUserStore } from "@/stores/use-user-store";
import { DEFAULT_CANVAS_BACKGROUND, type CanvasBackgroundMode } from "@/lib/canvas-theme";
import type { CanvasAction, CanvasAgentConfig, CanvasAssistantSession, CanvasConnection, CanvasNodeData, CanvasPendingAgentRequest, ViewportTransform } from "../types";
import { useCanvasUiStore } from "./use-canvas-ui-store";
import { useCanvasChatStore } from "./use-canvas-chat-store";

export type CanvasSidePanelState = {
    open: boolean;
    width: number;
};

export const DEFAULT_CANVAS_SIDE_PANEL: CanvasSidePanelState = { open: false, width: 280 };
export const DEFAULT_CANVAS_AGENT_PANEL: CanvasSidePanelState = { open: false, width: 390 };

export type CanvasProject = {
    id: string;
    title: string;
    createdAt: string;
    updatedAt: string;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    agentConfig: CanvasAgentConfig | null;
    autoTitlePending: boolean;
    pendingAgentRequest?: CanvasPendingAgentRequest;
    actionLog?: CanvasAction[];
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
    viewport: ViewportTransform;
    sidePanel: CanvasSidePanelState;
    agentPanel: CanvasSidePanelState;
};

type CanvasStore = {
    hydrated: boolean;
    projects: CanvasProject[];
    errors: Record<string, string>;
    createProject: (title?: string, options?: { agentConfig?: CanvasAgentConfig; pendingAgentRequest?: CanvasPendingAgentRequest }) => string;
    importProject: (project: Partial<CanvasProject>) => string;
    openProject: (id: string) => CanvasProject | null;
    renameProject: (id: string, title: string) => void;
    deleteProjects: (ids: string[]) => void;
    acceptRestore: (project: CanvasProject) => void;
    updateProject: (id: string, patch: Partial<Omit<CanvasProject, "id" | "createdAt" | "updatedAt">>) => void;
    appendActions: (id: string, actions: CanvasAction[]) => void;
};

type CachedProject = { project: CanvasProject; baseUpdatedAt: string; pending?: CanvasProject };
type Save = CachedProject & { timer?: ReturnType<typeof setTimeout>; draftKey?: string; sending?: boolean; conflict?: boolean; failures: number };
type Session = { token: string; userId: string; cache: LocalForage; saves: Map<string, Save>; enabled: boolean; loading?: Promise<void>; library?: Promise<void> };
let session: Session | undefined;

function reportError(id: string, error: string) {
    const { errors } = useCanvasStore.getState();
    if ((errors[id] || "") === error) return;
    useCanvasStore.setState({ errors: { ...errors, [id]: error } });
}

function removeCache(owner: Session, key: string) {
    void owner.cache.removeItem(key).catch((error) => {
        console.error("Canvas cache removal failed", error);
        if (session === owner) reportError("cache", "画布缓存清理失败");
    });
}

function cacheProject(owner: Session, save: Save) {
    const { project, baseUpdatedAt, pending } = save;
    const previous = save.draftKey;
    if (project.updatedAt !== baseUpdatedAt) save.draftKey = `draft:${nanoid()}`;
    const key = save.draftKey ?? project.id;
    void owner.cache.setItem(key, { project, baseUpdatedAt, pending }).then(() => {
        if (previous && previous !== key) removeCache(owner, previous);
    }).catch((error) => {
        console.error("Canvas cache write failed", error);
        if (session === owner) reportError(project.id, "画布本地保存失败，请勿关闭页面");
    });
}

function scheduleSave(owner: Session, save: Save, delay = 400) {
    clearTimeout(save.timer);
    if (!owner.enabled || save.conflict) return;
    save.timer = setTimeout(() => {
        save.timer = undefined;
        void flushProjectSave(owner, save);
    }, delay);
}

async function flushProjectSave(owner: Session, save: Save) {
    const { baseUpdatedAt } = save;
    const project = save.pending ?? save.project;
    const id = project.id;
    const active = () => session === owner && owner.saves.get(id) === save && useUserStore.getState().token === owner.token;
    if (!active() || save.sending || save.conflict || project.updatedAt === baseUpdatedAt) return;
    save.sending = true;
    save.pending = project;
    try {
        const saved = await saveCanvasProject(owner.token, project, baseUpdatedAt);
        if (!active()) return;
        if (saved?.id !== id || saved.updatedAt !== project.updatedAt) throw new Error("画布版本冲突");
        save.baseUpdatedAt = saved.updatedAt;
        save.failures = 0;
        save.pending = undefined;
        reportError(id, "");
        if (save.project === project && save.draftKey) {
            removeCache(owner, save.draftKey);
            save.draftKey = undefined;
        }
        cacheProject(owner, save);
        if (save.project !== project && !save.timer) scheduleSave(owner, save, 0);
    } catch (error) {
        if (!active()) return;
        if (error instanceof Error && error.message === "画布版本冲突") {
            save.conflict = true;
            reportError(id, "画布已在其他页面更新或删除。本页修改未同步，刷新后可在画布库查看冲突草稿。");
            return;
        }
        reportError(id, "画布云端保存失败，正在自动重试");
        scheduleSave(owner, save, Math.min(30000, 1500 * 2 ** save.failures++));
    } finally {
        save.sending = false;
    }
}

// 只落盘有 storageKey 兜底节点的空 content，运行时页面状态仍保留当前会话的 blob: 显示地址。
function withoutSessionBlobs(project: CanvasProject): CanvasProject {
    const deadOnReload = (content?: string, storageKey?: string) => Boolean(storageKey && content?.startsWith("blob:"));
    if (!project.nodes.some((node) => deadOnReload(node.metadata?.content, node.metadata?.storageKey) || node.metadata?.layers?.some((layer) => deadOnReload(layer.content, layer.storageKey)))) return project;
    return {
        ...project,
        nodes: project.nodes.map((node) => {
            const meta = node.metadata;
            if (!meta || (!deadOnReload(meta.content, meta.storageKey) && !meta.layers?.some((layer) => deadOnReload(layer.content, layer.storageKey)))) return node;
            return {
                ...node,
                metadata: {
                    ...meta,
                    ...(deadOnReload(meta.content, meta.storageKey) ? { content: "" } : {}),
                    ...(meta.layers ? { layers: meta.layers.map((layer) => deadOnReload(layer.content, layer.storageKey) ? { ...layer, content: "" } : layer) } : {}),
                },
            };
        }),
    };
}

function queueProjectSave(input: CanvasProject) {
    const owner = session;
    if (!owner) return;
    const project = withoutSessionBlobs(input);
    const save: Save = owner.saves.get(project.id) || { project, baseUpdatedAt: "", failures: 0 };
    save.project = project;
    owner.saves.set(project.id, save);
    cacheProject(owner, save);
    if (!save.pending) scheduleSave(owner, save);
}

function sameVersion(remote: CanvasProject | undefined, local: CanvasProject | undefined) {
    return remote && local && remote.updatedAt === local.updatedAt && JSON.stringify(remote) === JSON.stringify(local);
}

// 直链新建时只需算出默认名称的序号，同时计入本地尚未同步的项目和冲突草稿。
export async function canvasProjectCount() {
    const owner = session;
    await owner?.loading;
    if (!owner || owner !== session) return;
    if (useCanvasStore.getState().hydrated) return useCanvasStore.getState().projects.length;
    let ids: Set<string>;
    try {
        ids = new Set(await listCanvasProjectIds(owner.token));
    } catch (error) {
        console.error("Canvas project ID lookup failed", error);
        if (owner !== session) return;
        // 沿用完整列表的离线恢复和错误提示，断网时仍能从本地画布新建。
        await ensureCanvasLibrary();
        if (owner === session) return useCanvasStore.getState().projects.length;
        return;
    }
    if (owner !== session) return;
    for (const project of useCanvasStore.getState().projects) ids.add(project.id);
    return ids.size;
}

export async function ensureCanvasLibrary(projectId?: string) {
    const owner = session;
    if (!owner) return;
    await owner.loading;
    const state = useCanvasStore.getState();
    if (session !== owner || state.hydrated || (projectId && state.openProject(projectId))) return;
    owner.library ??= loadProjects(owner);
    await owner.library;
}

async function loadProjects(owner: Session, editorId?: string) {
    const local = new Map<string, CachedProject>();
    // 补读期间保存可能完成或换键，只排除本页已接管的草稿，保留其他标签页的新草稿。
    const startingIds = new Set(owner.saves.keys());
    const knownDrafts = new Set(Array.from(owner.saves.values(), (save) => save.draftKey));
    const remember = (entry: CachedProject | null, key: string) => {
        if (knownDrafts.has(key)) return;
        if (entry?.project?.id && Array.isArray(entry.project.nodes)) local.set(key, entry);
    };
    // 直链只读当前画布和待同步的草稿，其他画布在进入项目列表时再读取。
    const readCache = async () => {
        if (!editorId) return owner.cache.iterate<CachedProject, void>(remember);
        const keys = (await owner.cache.keys()).filter((key) => key === editorId || key.startsWith("draft:"));
        const entries = await Promise.allSettled(keys.map((key) => owner.cache.getItem<CachedProject>(key)));
        entries.forEach((entry, index) => {
            if (entry.status === "fulfilled") remember(entry.value, keys[index]);
        });
        const failure = entries.find((entry) => entry.status === "rejected");
        if (failure) throw failure.reason;
    };
    const [cached, config, remote] = await Promise.allSettled([readCache(), fetchUserConfig(owner.token, "startup"), listCanvasProjects(owner.token, editorId)]);
    if (session !== owner) return;
    if (config.status === "fulfilled") owner.enabled = config.value.syncCapabilities?.userData === true;
    const deleted = (id: string) => startingIds.has(id) && !owner.saves.has(id);
    const data = remote.status === "fulfilled" && Array.isArray(remote.value) ? remote.value.filter((item) => !deleted(item.id)) : undefined;
    for (const [key, entry] of local) if (deleted(entry.project.id)) local.delete(key);
    const errors: Record<string, string> = { ...useCanvasStore.getState().errors };
    delete errors.load;
    delete errors.cache;
    if (!data || config.status === "rejected") errors.load = "画布同步连接失败，请检查网络后刷新";
    if (cached.status === "rejected") {
        console.error("Canvas cache read failed", cached.reason);
        errors.cache = "画布缓存读取失败";
    }
    const pending = new Map<string, Map<string, CachedProject>>();
    if (editorId) {
        for (const [key, entry] of local) {
            const id = entry.project.id;
            if (id === editorId || data?.some((item) => item.id === id)) continue;
            const drafts = pending.get(id) ?? new Map<string, CachedProject>();
            drafts.set(key, entry);
            pending.set(id, drafts);
            local.delete(key);
        }
    }
    mergeProjects(owner, local, data, !editorId, errors);
    // 其他项目的草稿也要恢复和重试，但不让它们的网络请求阻塞当前画布。
    for (const [id, drafts] of pending) {
        if (session !== owner) return;
        try {
            const projects = await listCanvasProjects(owner.token, id);
            if (!Array.isArray(projects)) throw new Error("画布草稿版本响应无效");
            if (session === owner) mergeProjects(owner, drafts, projects, false, useCanvasStore.getState().errors);
        } catch (error) {
            console.error("Canvas draft lookup failed", error);
            if (session === owner) return loadProjects(owner);
            return;
        }
    }
}

function mergeProjects(owner: Session, local: Map<string, CachedProject>, remote: CanvasProject[] | undefined, hydrated: boolean, errors: Record<string, string>) {
    const online = remote !== undefined;
    const projects = new Map<string, CanvasProject>();
    if (online) {
        for (const project of remote) projects.set(project.id, project);
    } else {
        for (const [key, entry] of local) if (key === entry.project.id) projects.set(key, entry.project);
    }
    // 补齐列表期间，当前编辑器可能已经保存了新版本。只保留有未保存改动、比远端更新或仍在编辑页打开的内存版本；其余干净旧版本让位给远端（含远端已删除）。
    const editorId = typeof window !== "undefined" ? window.location?.pathname.match(/^\/canvas\/([A-Za-z0-9_-]+)\/?$/)?.[1] : undefined;
    const active = useCanvasStore.getState().projects;
    const handled = new Set<string>();
    for (const project of active) {
        const save = owner.saves.get(project.id);
        const dirty = !save || Boolean(save.pending || save.sending || save.conflict || save.project.updatedAt !== save.baseUpdatedAt);
        if (online && !dirty && project.id !== editorId) {
            const remoteProject = projects.get(project.id);
            const remoteWins = !remoteProject
                || Date.parse(remoteProject.updatedAt) > Date.parse(project.updatedAt)
                || (remoteProject.updatedAt === project.updatedAt && !sameVersion(remoteProject, project));
            if (remoteWins) {
                if (save) {
                    clearTimeout(save.timer);
                    owner.saves.delete(project.id);
                }
                continue;
            }
        }
        projects.set(project.id, project);
        handled.add(project.id);
        const key = owner.saves.get(project.id)?.draftKey;
        if (key) handled.add(key);
    }
    for (const [key, entry] of local) {
        const { project, baseUpdatedAt } = entry;
        if (project.updatedAt === baseUpdatedAt) continue;
        if (handled.has(key)) continue;
        const current = projects.get(project.id);
        const base = current?.updatedAt ?? "";
        if (online && sameVersion(current, project)) {
            if (key !== project.id) removeCache(owner, key);
            continue;
        }
        const conflict = owner.saves.has(project.id) || (online && base !== baseUpdatedAt && !sameVersion(current, entry.pending));
        const draft = conflict ? {
            ...project, id: key.startsWith("draft:") ? key.slice(6) : nanoid(), title: `${project.title}（冲突草稿）`,
            pendingAgentRequest: undefined, autoTitlePending: false,
        } : project;
        const save: Save = { project: draft, baseUpdatedAt: conflict ? "" : online ? base : baseUpdatedAt, draftKey: key, failures: 0 };
        if (!online && !conflict) save.pending = entry.pending;
        projects.set(draft.id, draft);
        owner.saves.set(draft.id, save);
        if (!conflict) scheduleSave(owner, save);
    }
    for (const project of projects.values()) {
        if (owner.saves.has(project.id)) continue;
        const save = { project, baseUpdatedAt: project.updatedAt, failures: 0 };
        owner.saves.set(project.id, save);
        const cachedProject = local.get(project.id);
        if (!cachedProject || (cachedProject.baseUpdatedAt === cachedProject.project.updatedAt && cachedProject.baseUpdatedAt !== project.updatedAt)) cacheProject(owner, save);
    }
    useCanvasStore.setState({ hydrated, projects: [...projects.values()].sort((first, second) => Date.parse(second.updatedAt) - Date.parse(first.updatedAt)), errors });
}

export const useCanvasStore = create<CanvasStore>((set, get) => {
    function addProject(source: Partial<CanvasProject>, creating = false) {
        const now = new Date().toISOString();
        const project: CanvasProject = {
            id: nanoid(),
            title: source.title || "导入画布",
            createdAt: source.createdAt || now,
            updatedAt: now,
            nodes: source.nodes || [],
            connections: source.connections || [],
            chatSessions: (source.chatSessions || []).map((chat) => ({ ...chat, codexThreadId: undefined, codexServiceId: undefined })),
            activeChatId: source.activeChatId || null,
            agentConfig: source.agentConfig || null,
            autoTitlePending: creating,
            pendingAgentRequest: creating ? source.pendingAgentRequest : undefined,
            actionLog: source.actionLog || [],
            backgroundMode: source.backgroundMode || DEFAULT_CANVAS_BACKGROUND,
            showImageInfo: source.showImageInfo || false,
            viewport: source.viewport || { x: 0, y: 0, k: 1 },
            sidePanel: source.sidePanel || DEFAULT_CANVAS_SIDE_PANEL,
            agentPanel: source.agentPanel || DEFAULT_CANVAS_AGENT_PANEL,
        };
        set((state) => ({ projects: [project, ...state.projects] }));
        queueProjectSave(project);
        return project.id;
    }

    return {
        hydrated: false,
        projects: [],
        errors: {},
        createProject: (title = "未命名画布", options) =>
            addProject(
                {
                    title,
                    agentConfig: options?.agentConfig,
                    pendingAgentRequest: options?.pendingAgentRequest,
                    agentPanel: options?.pendingAgentRequest ? { ...DEFAULT_CANVAS_AGENT_PANEL, open: true } : DEFAULT_CANVAS_AGENT_PANEL,
                },
                true,
            ),
        importProject: (source) => addProject(source),
        openProject: (id) => get().projects.find((item) => item.id === id) || null,
        renameProject: (id, title) => {
            const project = get().openProject(id);
            if (project) get().updateProject(id, { title: title.trim() || project.title, autoTitlePending: false });
        },
        deleteProjects: (ids) => {
            for (const id of ids) {
                const save = session?.saves.get(id);
                clearTimeout(save?.timer);
                session?.saves.delete(id);
                if (session && save?.draftKey) removeCache(session, save.draftKey);
                if (session) removeCache(session, id);
                reportError(id, "");
            }
            void deleteImagePreviews(
                get()
                    .projects.filter((project) => ids.includes(project.id))
                    .flatMap((project) => project.nodes.map((node) => `canvas-node:${project.id}:${node.id}`)),
            );
            set((state) => ({ projects: state.projects.filter((project) => !ids.includes(project.id)) }));
        },
        acceptRestore: (project) => {
            if (!session || !get().openProject(project.id)) return;
            const previous = session.saves.get(project.id);
            clearTimeout(previous?.timer);
            if (previous?.draftKey) removeCache(session, previous.draftKey);
            const save = { project, baseUpdatedAt: project.updatedAt, failures: 0 };
            session.saves.set(project.id, save);
            cacheProject(session, save);
            reportError(project.id, "");
            set((state) => ({ projects: state.projects.map((item) => (item.id === project.id ? project : item)) }));
        },
        updateProject: (id, patch) => {
            const project = get().openProject(id);
            if (!project || Object.entries(patch).every(([key, value]) => project[key as keyof CanvasProject] === value)) return;
            const updatedAt = new Date(Math.max(Date.now(), Date.parse(project.updatedAt) + 1)).toISOString();
            const next = { ...project, ...patch, updatedAt };
            set((state) => ({ projects: state.projects.map((item) => (item.id === id ? next : item)) }));
            queueProjectSave(next);
        },
        appendActions: (id, actions) => {
            const project = get().openProject(id);
            if (project && actions.length) get().updateProject(id, { actionLog: [...(project.actionLog || []), ...actions].slice(-200) });
        },
    };
});

function switchAccount() {
    const { user, token, isReady, isLoading } = useUserStore.getState();
    if (!isReady || (session && session.token === token && session.userId === user?.id)) return;
    session?.saves.forEach((save) => clearTimeout(save.timer));
    session = undefined;
    useCanvasStore.setState({ projects: [], hydrated: false, errors: {} });
    useCanvasUiStore.setState({ selectedProjectIds: [], deleteProjectIds: [], editingProjectId: null, editingProjectTitle: "" });
    useCanvasChatStore.setState({ sessions: [] });
    if (!user || !token || isLoading) return;
    const cache = localforage.createInstance({ name: `infinite-canvas:projects:${user.id}`, storeName: "projects" });
    session = { token, userId: user.id, cache, saves: new Map(), enabled: false };
    const editorId = typeof window !== "undefined" && window.location?.pathname.match(/^\/canvas\/([A-Za-z0-9_-]+)\/?$/)?.[1];
    session.loading = loadProjects(session, editorId || undefined);
}

if (typeof window !== "undefined") {
    useUserStore.subscribe((state) => {
        if (!state.user) switchAccount();
        else queueMicrotask(switchAccount);
    });
    queueMicrotask(switchAccount);
}
