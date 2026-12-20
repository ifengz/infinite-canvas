import { afterAll, expect, mock, test } from "bun:test";
import { createStore } from "zustand/vanilla";

// 两条素材：第一条的本地图片已经读不出来，第二条正常。
const assets = [
    { id: "broken", kind: "image", title: "", coverUrl: "blob:cover", tags: [], createdAt: "", updatedAt: "", data: { dataUrl: "blob:old", storageKey: "image:u:broken", width: 1, height: 1, bytes: 1, mimeType: "image/png" } },
    { id: "fine", kind: "text", title: "", coverUrl: "", tags: [], createdAt: "", updatedAt: "", data: { content: "hello" } },
];

mock.module("@/stores/use-user-store", () => ({ useUserStore: createStore(() => ({ user: null, token: "" })) }));
mock.module("@/lib/localforage-storage", () => ({ localForageStorage: { getItem: async () => JSON.stringify({ state: { assets }, version: 0 }), setItem: async () => undefined, removeItem: async () => undefined } }));
mock.module("@/services/image-storage", () => ({
    resolveImageUrl: async (key: string) => {
        if (key === "image:u:broken") throw new Error("本地图片已丢失");
        return "blob:new";
    },
    uploadImage: async () => {
        throw new Error("不应上传");
    },
    cleanupUnusedImages: async () => undefined,
    collectImageStorageKeys: () => new Set<string>(),
}));
mock.module("@/services/file-storage", () => ({ resolveMediaUrl: async (_key: string, url: string) => url, collectMediaStorageKeys: () => new Set<string>() }));
mock.module("@/services/api/user-config", () => ({ fetchUserAssetData: async () => [], syncUserAssetData: async () => undefined }));

const { useAssetStore } = await import("./use-asset-store");
afterAll(() => mock.restore());

test("one broken asset does not wipe the asset library when it loads", async () => {
    // 水合失败时 store 停在空列表，下一次写入就会把空列表存回去，等于清空素材库。
    await useAssetStore.persist.rehydrate();
    expect(useAssetStore.getState().assets.map((asset) => asset.id)).toEqual(["broken", "fine"]);
});
