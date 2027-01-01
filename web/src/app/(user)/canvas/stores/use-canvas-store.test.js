import { afterAll, expect, mock, test } from "bun:test";
import axios from "axios";
import { createStore } from "zustand/vanilla";

const user = createStore(() => ({ isReady: true, user: null, token: "" }));
const cache = new Map();
const files = new Map();
const writes = [];
let remote = [];
let loseResponse = false;

mock.module("@/stores/use-user-store", () => ({ useUserStore: user }));
mock.module("@/lib/localforage-storage", () => ({ localForageStorage: { getItem: async () => null } }));
mock.module("@/stores/use-agent-skill-store", () => ({ loadLocalAgentSkills: async () => [], useAgentSkillStore: createStore(() => ({ loadSkills: async () => {}, userSkills: [], systemSkills: [] })) }));
mock.module("./use-canvas-ui-store", () => ({ useCanvasUiStore: createStore(() => ({})) }));
// 保留 user-config 的真实导出，避免同进程内的模型选择测试读到残缺模块。
const adapter = axios.defaults.adapter;
axios.defaults.adapter = async (config) => {
    if (config.url !== "/api/v1/user-config" && config.url !== "/api/v1/user-data/assets") throw new Error(config.url);
    const data = config.url === "/api/v1/user-config" ? { syncCapabilities: { userData: true } } : [];
    return { status: 200, statusText: "OK", headers: {}, config, data: { code: 0, data } };
};
mock.module("localforage", () => ({ default: { createInstance: ({ storeName }) => {
    const entries = storeName === "projects" ? cache : new Map();
    if (storeName !== "projects") files.set(storeName, entries);
    return {
        keys: async () => [...entries.keys()],
        iterate: async (visit) => entries.forEach((entry, key) => visit(structuredClone(entry), key)),
        setItem: async (key, entry) => entries.set(key, structuredClone(entry)),
        removeItem: async (key) => entries.delete(key),
    };
} } }));
mock.module("@/services/api/canvas-tasks", () => ({
    listCanvasProjects: async () => structuredClone(remote),
    saveCanvasProject: async (_token, project, base) => {
        writes.push([project.title, base]);
        const current = remote.find((item) => item.id === project.id);
        if ((current?.updatedAt ?? "") !== base && JSON.stringify(current) !== JSON.stringify(project)) throw new Error("画布版本冲突");
        remote = [structuredClone(project)];
        if (loseResponse) {
            loseResponse = false;
            throw new Error("lost response");
        }
        return project;
    },
}));

const { localFileKey } = await import("@/services/image-storage");
const { useAssetStore } = await import("@/stores/use-asset-store");
globalThis.window = {};
const { useCanvasStore } = await import("./use-canvas-store");
delete globalThis.window;
afterAll(() => {
    axios.defaults.adapter = adapter;
    mock.restore();
});

const state = useCanvasStore.getState;
const original = { id: "canvas", title: "original", nodes: [], updatedAt: "2026-01-01T00:00:00.000Z" };

async function reload() {
    user.setState({ user: null, token: "" });
    user.setState({ user: { id: "active" }, token: "session" });
    await new Promise((resolve) => {
        const unsubscribe = useCanvasStore.subscribe(({ hydrated }) => {
            if (!hydrated) return;
            unsubscribe();
            resolve();
        });
    });
}

test("a remote edit keeps the unsent draft as a separate project across reloads", async () => {
    remote = [original];
    await reload();
    state().renameProject(original.id, "draft");
    remote = [{ ...original, title: "remote", updatedAt: "2026-01-02T00:00:00.000Z" }];
    await reload();
    const draft = state().projects.find((project) => project.id !== original.id);
    expect(draft.title).toBe("draft（冲突草稿）");
    await reload();
    expect(state().openProject(draft.id).title).toBe(draft.title);
    expect(state().openProject(original.id).title).toBe("remote");
    expect(writes).toHaveLength(0);
});

test("an acknowledgement from another tab cannot remove later edits", async () => {
    cache.clear();
    remote = [original];
    await reload();
    state().renameProject(original.id, "first");
    const first = [...cache.keys()].find((key) => key.startsWith("draft:"));
    const recovered = structuredClone(cache.get(first).project);
    state().renameProject(original.id, "newer");
    remote = [recovered];
    cache.delete(first);
    await reload();
    expect(state().projects.some((project) => project.title.startsWith("newer"))).toBe(true);
});

test("stale tab cleanup keeps another tab's local files and all referenced or foreign files", async () => {
    await reload();
    const expected = new Map();
    const nodes = [];
    for (const [storeName, prefix] of [["image_files", "image"], ["media_files", "audio"]]) {
        const keys = [localFileKey(prefix, "other"), `${prefix}:unknown`, localFileKey(prefix, "active"), localFileKey(prefix, "active")];
        nodes.push({ metadata: { storageKey: keys[2] } });
        for (const key of keys) files.get(storeName).set(key, true);
        expected.set(storeName, keys);
    }
    let cleanup;
    globalThis.window = { setTimeout: (run) => { cleanup = run(); } };
    try {
        useAssetStore.getState().cleanupImages({ nodes }, new Map([["candidate", localFileKey("image", "active")]]));
        expect(cleanup).toBeDefined();
        await cleanup;
    } finally {
        delete globalThis.window;
    }
    for (const [name, keys] of expected) expect([...files.get(name).keys()]).toEqual(keys);
});

for (const refresh of [false, true]) {
    test(`a lost acknowledgement keeps the next edit, refresh=${refresh}`, async () => {
        cache.clear();
        writes.length = 0;
        remote = [original];
        await reload();
        loseResponse = true;
        state().renameProject(original.id, "first");
        await Bun.sleep(500);
        expect(state().errors.canvas).toContain("重试");
        const accepted = remote[0].updatedAt;
        state().renameProject(original.id, "second");
        if (refresh) await reload();
        await Bun.sleep(refresh ? 550 : 1650);
        const first = ["first", original.updatedAt];
        expect(writes).toEqual([first, ...(refresh ? [] : [first]), ["second", accepted]]);
        expect(remote[0].title).toBe("second");
        expect(state().errors.canvas).toBeFalsy();
        expect([...cache.keys()]).toEqual([original.id]);
    });
}

test("project save strips session blob urls for keyed nodes without touching runtime state", async () => {
    cache.clear();
    remote = [];
    await reload();
    const id = state().createProject("blobs");
    const nodes = [{
        id: "n1", type: "image", position: { x: 0, y: 0 }, width: 100, height: 100,
        metadata: { content: "blob:http://localhost:2325/a", storageKey: "image:k1", layers: [{ id: "layer-0", content: "blob:http://localhost:2325/l0", storageKey: "image:l0" }] },
    }];
    state().updateProject(id, { nodes });
    expect(state().openProject(id).nodes[0].metadata.content).toBe("blob:http://localhost:2325/a");
    await Bun.sleep(500);
    const saved = remote.find((item) => item.id === id);
    expect(saved.nodes[0].metadata.content).toBe("");
    expect(saved.nodes[0].metadata.storageKey).toBe("image:k1");
    expect(saved.nodes[0].metadata.layers[0].content).toBe("");
});
