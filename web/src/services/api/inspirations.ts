import { apiGet, apiPost } from "./request";
import { useUserStore } from "@/stores/use-user-store";

export type InspirationInfo = {
    id: string;
    title: string;
    sourceUrl?: string;
    sourceImageUrl?: string;
    created: number;
    shared?: boolean;
    bytes?: number;
    mimeType?: string;
    blob?: Blob;
};

const endpoint = "/api/v1/inspirations";
export const inspirationPageSize = 24;

function session(owner: string) {
    const { user, token } = useUserStore.getState();
    if (!token || user?.id !== owner) throw new Error("账号已变更，请刷新画布");
    return token;
}

export async function fetchInspirations(owner: string, type: string, page: number, signal: AbortSignal) {
    const data = await apiGet<{ items: InspirationInfo[]; total: number }>(endpoint, { type, page, pageSize: inspirationPageSize }, session(owner), signal);
    if (!Array.isArray(data?.items) || !Number.isInteger(data.total)) throw new Error("灵感列表异常");
    return data;
}

export async function uploadInspiration(owner: string, blob: Blob, meta: Pick<InspirationInfo, "title" | "sourceUrl" | "sourceImageUrl">) {
    const form = new FormData();
    form.append("file", blob, "image");
    form.append("title", meta.title);
    if (meta.sourceUrl) form.append("sourceUrl", meta.sourceUrl);
    if (meta.sourceImageUrl) form.append("sourceImageUrl", meta.sourceImageUrl);
    const response = await fetch(endpoint, { method: "POST", headers: { Authorization: `Bearer ${session(owner)}` }, body: form, signal: AbortSignal.timeout(17000) });
    const result = await response.json();
    if (!response.ok || result?.code !== 0 || typeof result.data !== "boolean") throw new Error(result?.msg || "灵感上传失败");
    return result.data as boolean;
}

export async function inspirationBlob(owner: string, item: Pick<InspirationInfo, "id" | "mimeType" | "bytes" | "blob">, signal?: AbortSignal) {
    if (item.blob) return item.blob;
    const response = await fetch(`${endpoint}/${encodeURIComponent(item.id)}/content`, { signal, headers: { Authorization: `Bearer ${session(owner)}` } });
    const blob = await response.blob();
    session(owner);
    if (!response.ok || !blob.type.startsWith("image/") || !blob.size || (item.mimeType && blob.type !== item.mimeType) || (item.bytes !== undefined && blob.size !== item.bytes)) throw new Error("图片读取失败，可能已取消分享，请刷新灵感库");
    return blob;
}

export async function copyInspiration(owner: string, id: string) {
    const result = await apiPost<string>(`${endpoint}/${encodeURIComponent(id)}`, { action: "copy" }, session(owner));
    if (!result || typeof result !== "string") throw new Error("画布副本保存失败");
    return result;
}

export async function changeInspiration(owner: string, id: string, action: "share" | "unshare" | "delete") {
    const result = await apiPost<boolean>(`${endpoint}/${encodeURIComponent(id)}`, { action }, session(owner));
    if (result !== true) throw new Error("灵感操作失败");
}
