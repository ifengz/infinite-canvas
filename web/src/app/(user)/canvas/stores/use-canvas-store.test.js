import { afterAll, expect, mock, test } from "bun:test";
import { createStore } from "zustand/vanilla";

const user = createStore(() => ({ isReady: true, user: null, token: "" }));
const cache = new Map();
const files = new Map();
const writes = [];
let remote = [];
let loseResponse = false;

mock.module("@/stores/use-user-store", () => ({ useUserStore: user }));
mock.module("@/stores/use-asset-store", () => ({ useAssetStore: createStore(() => ({ assets: [] })) }));
mock.module("./use-canvas-ui-store", () => ({ useCanvasUiStore: createStore(() => ({})) }));
mock.module("@/services/api/user-config", () => ({ fetchUserConfig: async () => ({ syncCapabilities: { userData: true } }) }));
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

const { cleanupUnusedImages, localFileKey } = await import("@/services/image-storage");
const { cleanupUnusedMedia } = await import("@/services/file-storage");
globalThis.window = {};
const { useCanvasStore } = await import("./use-canvas-store");
delete globalThis.window;
afterAll(() => mock.restore());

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

test("local cleanup keeps foreign, unowned and referenced images and media", async () => {
    await reload();
    for (const [storeName, prefix, cleanup] of [["image_files", "image", cleanupUnusedImages], ["media_files", "audio", cleanupUnusedMedia]]) {
        const storage = files.get(storeName);
        const keep = [localFileKey(prefix, "other"), `${prefix}:unknown`, localFileKey(prefix, "active")];
        for (const key of [...keep, localFileKey(prefix, "active")]) storage.set(key, true);
        await cleanup({ nodes: [{ metadata: { storageKey: keep[2] } }] });
        expect([...storage.keys()]).toEqual(keep);
    }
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
