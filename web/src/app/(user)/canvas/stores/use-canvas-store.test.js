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
mock.module("@/lib/localforage-storage", () => ({ localForageStorage: { getItem: async () => null, setItem: async () => {} } }));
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
        getItem: async (key) => {
            if (key === "draft:unreadable") throw new Error("cache read failed");
            return structuredClone(entries.get(key) ?? null);
        },
        iterate: async (visit) => entries.forEach((entry, key) => visit(structuredClone(entry), key)),
        setItem: async (key, entry) => entries.set(key, structuredClone(entry)),
        removeItem: async (key) => entries.delete(key),
    };
} } }));
mock.module("@/services/api/canvas-tasks", () => ({
    listCanvasProjectIds: async () => remote.map((item) => item.id),
    listCanvasProjects: async (_token, id) => structuredClone(id ? remote.filter((item) => item.id === id) : remote),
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
const { useCanvasStore, ensureCanvasLibrary, canvasProjectCount } = await import("./use-canvas-store");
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

test("direct opening recovers conflicts and expanding the library preserves newer edits", async () => {
    const other = { ...original, id: "other" };
    remote = [original, other];
    cache.set("draft:copy", { project: { ...original, title: "unsent" }, baseUpdatedAt: "older" });
    globalThis.window = { location: { pathname: "/canvas/canvas" } };
    try {
        user.setState({ user: { id: "active" }, token: "session" });
        await Promise.resolve();
        await ensureCanvasLibrary(original.id);
        expect(await canvasProjectCount()).toBe(3);
        expect(state().hydrated).toBe(false);
        expect(state().openProject(other.id)).toBeNull();
        expect(state().openProject("copy").title).toBe("unsent（冲突草稿）");
        state().renameProject(original.id, "live");
        cache.set("draft:tab", { project: { ...original, title: "other tab" }, baseUpdatedAt: "older" });
        await Promise.all([ensureCanvasLibrary(), ensureCanvasLibrary()]);
        expect(state().hydrated).toBe(true);
        expect(state().openProject(original.id).title).toBe("live");
        expect(state().openProject(other.id)).toEqual(other);
        expect(state().openProject("tab").title).toBe("other tab（冲突草稿）");
        expect(state().projects).toHaveLength(4);
    } finally {
        user.setState({ user: null, token: "" });
        delete globalThis.window;
        cache.clear();
    }
});

test("expanding the library adopts a newer remote edit for a clean active project", async () => {
    cache.clear();
    const other = { ...original, id: "other" };
    remote = [original, other];
    globalThis.window = { location: { pathname: "/canvas/canvas" } };
    try {
        user.setState({ user: { id: "active" }, token: "session" });
        await Promise.resolve();
        await ensureCanvasLibrary(original.id);
        expect(state().openProject(original.id).title).toBe("original");
        expect(state().hydrated).toBe(false);
        const newer = { ...original, title: "server newer", updatedAt: "2026-01-02T00:00:00.000Z" };
        remote = [newer, other];
        globalThis.window.location.pathname = "/canvas";
        await ensureCanvasLibrary();
        expect(state().hydrated).toBe(true);
        expect(state().openProject(original.id).title).toBe("server newer");
        expect(state().openProject(original.id).updatedAt).toBe(newer.updatedAt);
        state().renameProject(original.id, "edited after");
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(writes.at(-1)).toEqual(["edited after", newer.updatedAt]);
    } finally {
        user.setState({ user: null, token: "" });
        delete globalThis.window;
        cache.clear();
        writes.length = 0;
    }
});

test("expanding the library keeps a mounted editor project so remote edits surface as save conflicts", async () => {
    cache.clear();
    const other = { ...original, id: "other" };
    remote = [original, other];
    globalThis.window = { location: { pathname: "/canvas/canvas" } };
    try {
        user.setState({ user: { id: "active" }, token: "session" });
        await Promise.resolve();
        await ensureCanvasLibrary(original.id);
        const newer = { ...original, title: "server newer", updatedAt: "2026-01-02T00:00:00.000Z" };
        remote = [newer, other];
        await ensureCanvasLibrary();
        expect(state().hydrated).toBe(true);
        expect(state().openProject(original.id).title).toBe("original");
        state().renameProject(original.id, "edited while remote changed");
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(state().errors[original.id]).toContain("画布已在其他页面更新或删除");
    } finally {
        user.setState({ user: null, token: "" });
        delete globalThis.window;
        cache.clear();
        writes.length = 0;
    }
});

test("expanding the library drops a clean active project deleted on the server", async () => {
    cache.clear();
    const other = { ...original, id: "other" };
    remote = [original, other];
    globalThis.window = { location: { pathname: "/canvas/canvas" } };
    try {
        user.setState({ user: { id: "active" }, token: "session" });
        await Promise.resolve();
        await ensureCanvasLibrary(original.id);
        expect(state().openProject(original.id)).toBeTruthy();
        remote = [other];
        globalThis.window.location.pathname = "/canvas";
        await ensureCanvasLibrary();
        expect(state().hydrated).toBe(true);
        expect(state().openProject(original.id)).toBeNull();
        expect(state().projects.map((project) => project.id)).toEqual(["other"]);
    } finally {
        user.setState({ user: null, token: "" });
        delete globalThis.window;
        cache.clear();
    }
});

test("an unreadable cache entry does not hide another unsent edit on direct open", async () => {
    cache.clear();
    remote = [original];
    cache.set("draft:unreadable", {});
    cache.set("draft:valid", { project: { ...original, title: "local edit", updatedAt: "2026-01-03T00:00:00.000Z" }, baseUpdatedAt: original.updatedAt });
    globalThis.window = { location: { pathname: "/canvas/canvas" } };
    try {
        user.setState({ user: { id: "active" }, token: "session" });
        await Promise.resolve();
        await ensureCanvasLibrary(original.id);
        expect(state().errors.cache).toBeTruthy();
        expect(state().openProject(original.id).title).toBe("local edit");
    } finally {
        user.setState({ user: null, token: "" });
        delete globalThis.window;
        cache.clear();
    }
});

test("asset removal keeps the file when draft references could not be read", async () => {
    remote = [original];
    await reload();
    const key = localFileKey("image", "active");
    const images = files.get("image_files");
    images.set(key, true);
    const callbacks = [];
    globalThis.window = { setTimeout: (run) => callbacks.push(run) };
    try {
        useCanvasStore.setState({ errors: { cache: "cache read failed" } });
        useAssetStore.setState({ assets: [{ id: "asset", kind: "image", data: { storageKey: key } }] });
        useAssetStore.getState().removeAsset("asset");
        await callbacks[0]();
        expect(useAssetStore.getState().assets).toHaveLength(0);
        expect(images.has(key)).toBe(true);
    } finally {
        images.delete(key);
        delete globalThis.window;
    }
});

test("removing a cloud asset issues one delete per file", async () => {
    await reload();
    const callbacks = [];
    const requests = [];
    const fetch = globalThis.fetch;
    globalThis.fetch = async (url, options) => {
        requests.push([options.method, url]);
        return Response.json({ code: 0 });
    };
    globalThis.window = { setTimeout: (run) => callbacks.push(run) };
    try {
        for (const kind of ["image", "video"]) {
            useAssetStore.setState({ assets: [{ id: kind, kind, data: { storageKey: "server:" + kind } }] });
            useAssetStore.getState().removeAsset(kind);
            await callbacks[0]();
            callbacks.length = 0;
        }
        expect(requests).toEqual([["DELETE", "/api/v1/files/image"], ["DELETE", "/api/v1/files/video"]]);
    } finally {
        globalThis.fetch = fetch;
        delete globalThis.window;
    }
});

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
